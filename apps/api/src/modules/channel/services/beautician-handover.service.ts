import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import type {
  BeauticianHandoverInput,
  BeauticianHandoverMigrators,
  ExecuteBeauticianHandoverInput,
} from '@meiliclub/shared';
import { EventService } from '../../event/services/event.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { BusinessException } from '../../../core/exceptions';

/** 审计/事件标记：channel.beautician_bound 事件 source 字段（区别于 WECOM_ADD） */
export const HANDOVER_BOUND_SOURCE = 'ADMIN_HANDOVER';

export const HANDOVER_ERRORS = {
  SUBJECT_MISSING: 'HANDOVER_SUBJECT_MISSING',
  STAFF_NOT_FOUND: 'HANDOVER_STAFF_NOT_FOUND',
  EMPLOYEE_NOT_FOUND: 'HANDOVER_EMPLOYEE_NOT_FOUND',
  TARGET_INVALID: 'HANDOVER_TARGET_INVALID',
  TARGET_SAME_AS_LEAVING: 'HANDOVER_TARGET_SAME_AS_LEAVING',
  CROSS_STORE_CONFIRM_REQUIRED: 'HANDOVER_CROSS_STORE_CONFIRM_REQUIRED',
} as const;

export interface HandoverMigratorsResolved {
  channelBinding: boolean;
  contactOwner: boolean;
  advisorAssignment: boolean;
  copilotTasks: boolean;
  clearContactOwner: boolean;
  returnTasksToPool: boolean;
}

export interface HandoverStepResult {
  step: string;
  ok: boolean;
  count: number;
  detail?: Record<string, number | string | boolean>;
  error?: string;
}

interface SubjectContext {
  leavingStaff: {
    id: string;
    externalId: number;
    name: string;
    storeId: string | null;
    employeeId: string | null;
  } | null;
  leavingEmployee: {
    id: string;
    name: string;
    wecomUserid: string | null;
    personExtId: number | null;
    phone: string | null;
  } | null;
  targetStaff: {
    id: string;
    externalId: number;
    name: string;
    storeId: string | null;
    employeeId: string | null;
    storeDealerExternalId: number | null;
  } | null;
  targetEmployee: { id: string; name: string } | null;
  /** 离职美容师/配对美容师的外部 id 集合（分账展示与待办匹配） */
  beauticianExternalIds: number[];
  /** 指向离职身份的 StaffAccount id 集合（待办 staffAccountId 匹配） */
  leavingStaffAccountIds: string[];
  migrators: HandoverMigratorsResolved;
}

const SAMPLE_LIMIT = 5;

function resolveMigrators(input?: BeauticianHandoverMigrators): HandoverMigratorsResolved {
  return {
    channelBinding: input?.channelBinding !== false,
    contactOwner: input?.contactOwner !== false,
    advisorAssignment: input?.advisorAssignment !== false,
    copilotTasks: input?.copilotTasks !== false,
    clearContactOwner: input?.clearContactOwner === true,
    returnTasksToPool: input?.returnTasksToPool === true,
  };
}

/**
 * 美容师离职交接（P0，owner 2026-12-31 口径）：
 * - 客户跟店走：默认迁移到同店接手美容师；无接手人清空美容师槽位、保留门店槽位；
 * - 人工确认闸门：仅管理端手动执行，预览（dry-run）与执行同一套影响面计算；
 * - 分账不自动迁移：ProfitSharingLedger / ProfitSharingBatch* / StaffPoints* / StoreSettlementRecord 一律只读；
 * - 停用后新单不再归属离职者：由 order-attribution.helper 的 isActive 过滤承担；
 * - 历史冻结不动：不建 REPLACED 行、不改历史订单归属快照与分账流水。
 */
@Injectable()
export class BeauticianHandoverService {
  private readonly logger = new Logger(BeauticianHandoverService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventService: EventService,
  ) {}

  /**
   * 管理端下拉候选：
   * - 在职 StoreStaff / Employee（可作离职对象或接手人）；
   * - 已停用但名下仍有未交接资产的身份（isActive=false 且有 ACTIVE 渠道绑定 / 归属客户 /
   *   ACTIVE 顾问分配单 / PENDING 待办）→ 打 pendingHandover 标记纳入离职下拉，
   *   供管理端看到「已停用·待交接」并继续执行人工交接（不进接手人下拉）。
   */
  async options() {
    const [storeStaffs, employees, inactiveStoreStaffs, inactiveEmployees] = await Promise.all([
      this.prisma.storeStaff.findMany({
        where: { isActive: true },
        select: {
          id: true,
          externalId: true,
          name: true,
          phone: true,
          storeId: true,
          employeeId: true,
          store: { select: { id: true, name: true } },
          employee: { select: { id: true, name: true, wecomUserid: true } },
        },
        orderBy: [{ name: 'asc' }],
      }),
      this.prisma.employee.findMany({
        where: { isActive: true },
        select: { id: true, name: true, wecomUserid: true, phone: true, title: true },
        orderBy: [{ sort: 'asc' }, { createdAt: 'desc' }],
      }),
      this.prisma.storeStaff.findMany({
        where: { isActive: false },
        select: {
          id: true,
          externalId: true,
          name: true,
          phone: true,
          storeId: true,
          employeeId: true,
          store: { select: { id: true, name: true } },
          employee: { select: { id: true, name: true, wecomUserid: true } },
        },
        orderBy: [{ name: 'asc' }],
      }),
      this.prisma.employee.findMany({
        where: { isActive: false },
        select: { id: true, name: true, wecomUserid: true, phone: true, title: true },
        orderBy: [{ sort: 'asc' }, { createdAt: 'desc' }],
      }),
    ]);

    const pendingStoreStaff = (
      await Promise.all(
        inactiveStoreStaffs.map(async (s) => {
          const [activeBindings, pendingTasks] = await Promise.all([
            this.prisma.channelBinding.count({
              where: { status: 'ACTIVE', storeStaffId: s.id },
            }),
            this.prisma.copilotTask.count({
              where: { status: 'PENDING', beauticianExternalId: s.externalId },
            }),
          ]);
          if (activeBindings === 0 && pendingTasks === 0) return null;
          return {
            id: s.id,
            externalId: s.externalId,
            name: s.name,
            phone: s.phone,
            storeId: s.storeId,
            storeName: s.store?.name ?? null,
            employeeId: s.employeeId,
            employee: s.employee,
            wecomPaired: Boolean(s.employee),
            isActive: false,
            pendingHandover: true,
            pendingHandoverCounts: { activeBindings, pendingTasks },
          };
        }),
      )
    ).filter((s): s is NonNullable<typeof s> => s !== null);

    const pendingEmployees = (
      await Promise.all(
        inactiveEmployees.map(async (e) => {
          const [ownedContacts, activeAssignments, pendingTasks] = await Promise.all([
            this.prisma.contact.count({ where: { ownerEmployeeId: e.id } }),
            this.prisma.advisorAssignment.count({
              where: { employeeId: e.id, status: 'ACTIVE' },
            }),
            this.prisma.copilotTask.count({ where: { status: 'PENDING', assigneeId: e.id } }),
          ]);
          if (ownedContacts === 0 && activeAssignments === 0 && pendingTasks === 0) return null;
          return {
            ...e,
            isActive: false,
            pendingHandover: true,
            pendingHandoverCounts: { ownedContacts, activeAssignments, pendingTasks },
          };
        }),
      )
    ).filter((e): e is NonNullable<typeof e> => e !== null);

    return {
      storeStaffs: [
        ...storeStaffs.map((s) => ({
          id: s.id,
          externalId: s.externalId,
          name: s.name,
          phone: s.phone,
          storeId: s.storeId,
          storeName: s.store?.name ?? null,
          employeeId: s.employeeId,
          employee: s.employee,
          wecomPaired: Boolean(s.employee),
          isActive: true,
          pendingHandover: false,
        })),
        ...pendingStoreStaff,
      ],
      employees: [
        ...employees.map((e) => ({ ...e, isActive: true, pendingHandover: false })),
        ...pendingEmployees,
      ],
    };
  }

  // ─── 预览（dry-run）──────────────────────────────────────────────

  async preview(input: BeauticianHandoverInput) {
    const ctx = await this.resolveContext(input);
    const warnings = this.buildWarnings(ctx, input.allowCrossStore === true);

    const [
      bindingTotal,
      bindingWecomAdded,
      bindingSample,
      contactTotal,
      contactSample,
      assignmentTotal,
      assignmentSample,
      taskTotal,
      taskSample,
      profitSharing,
      staffPoints,
    ] = await Promise.all([
      ctx.leavingStaff
        ? this.prisma.channelBinding.count({
            where: { status: 'ACTIVE', storeStaffId: ctx.leavingStaff.id },
          })
        : Promise.resolve(0),
      ctx.leavingStaff
        ? this.prisma.channelBinding.count({
            where: {
              status: 'ACTIVE',
              storeStaffId: ctx.leavingStaff.id,
              staffWecomAddedAt: { not: null },
            },
          })
        : Promise.resolve(0),
      ctx.leavingStaff
        ? this.prisma.channelBinding.findMany({
            where: { status: 'ACTIVE', storeStaffId: ctx.leavingStaff.id },
            select: {
              id: true,
              userId: true,
              storeId: true,
              staffWecomAddedAt: true,
              user: { select: { id: true, username: true, nickname: true, phone: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: SAMPLE_LIMIT,
          })
        : Promise.resolve([]),
      ctx.leavingEmployee
        ? this.prisma.contact.count({ where: { ownerEmployeeId: ctx.leavingEmployee.id } })
        : Promise.resolve(0),
      ctx.leavingEmployee
        ? this.prisma.contact.findMany({
            where: { ownerEmployeeId: ctx.leavingEmployee.id },
            select: { id: true, userId: true, nickname: true, phone: true },
            orderBy: { lastActiveAt: 'desc' },
            take: SAMPLE_LIMIT,
          })
        : Promise.resolve([]),
      ctx.leavingEmployee
        ? this.prisma.advisorAssignment.count({
            where: { employeeId: ctx.leavingEmployee.id, status: 'ACTIVE' },
          })
        : Promise.resolve(0),
      ctx.leavingEmployee
        ? this.prisma.advisorAssignment.findMany({
            where: { employeeId: ctx.leavingEmployee.id, status: 'ACTIVE' },
            select: { id: true, subjectType: true, subjectId: true, assignedAt: true },
            orderBy: { assignedAt: 'desc' },
            take: SAMPLE_LIMIT,
          })
        : Promise.resolve([]),
      this.countLeavingTasks(ctx),
      this.prisma.copilotTask.findMany({
        where: this.buildLeavingTaskWhere(ctx),
        select: {
          id: true,
          title: true,
          status: true,
          surface: true,
          contactId: true,
          userId: true,
          staffAccountId: true,
          beauticianExternalId: true,
          assigneeId: true,
        },
        orderBy: { triggerAt: 'desc' },
        take: SAMPLE_LIMIT,
      }),
      this.aggregateUnsettledProfitSharing(ctx),
      this.aggregateStaffPoints(ctx),
    ]);

    const targetStaffId = ctx.targetStaff?.id ?? null;
    const targetEmployeeId = ctx.targetEmployee?.id ?? null;
    const crossStoreRequired = this.isCrossStoreRequired(ctx);

    return {
      leaving: {
        storeStaff: ctx.leavingStaff,
        employee: ctx.leavingEmployee,
      },
      target: {
        storeStaff: ctx.targetStaff,
        employee: ctx.targetEmployee,
      },
      resolvedTarget: { storeStaffId: targetStaffId, employeeId: targetEmployeeId },
      crossStoreRequired,
      migrators: ctx.migrators,
      warnings,
      channelBindings: ctx.leavingStaff
        ? {
            enabled: ctx.migrators.channelBinding,
            total: bindingTotal,
            wecomAdded: bindingWecomAdded,
            pendingWecom: bindingTotal - bindingWecomAdded,
            action: targetStaffId ? 'REASSIGN' : 'CLEAR_STAFF_SLOT',
            sample: bindingSample,
          }
        : null,
      contacts: ctx.leavingEmployee
        ? {
            enabled: ctx.migrators.contactOwner,
            total: contactTotal,
            action: targetEmployeeId
              ? 'REASSIGN'
              : ctx.migrators.clearContactOwner
                ? 'CLEAR'
                : 'SKIP',
            sample: contactSample,
          }
        : null,
      advisorAssignments: ctx.leavingEmployee
        ? {
            enabled: ctx.migrators.advisorAssignment,
            total: assignmentTotal,
            action: targetEmployeeId ? 'REASSIGN' : 'REVOKE',
            sample: assignmentSample,
          }
        : null,
      copilotTasks: {
        enabled: ctx.migrators.copilotTasks,
        total: taskTotal,
        action: this.isReturnTasksToPool(ctx) ? 'RETURN_TO_POOL' : 'REASSIGN',
        sample: taskSample,
      },
      profitSharing,
      staffPoints,
    };
  }

  // ─── 执行（可重入分步；每步独立事务/捕获失败）─────────────────────

  async execute(input: ExecuteBeauticianHandoverInput, adminId: string) {
    if (!input.confirm) {
      throw new BusinessException({
        message: '请确认离职交接后再执行',
        errorCode: HANDOVER_ERRORS.SUBJECT_MISSING,
      });
    }
    const ctx = await this.resolveContext(input);
    if (this.isCrossStoreRequired(ctx) && !input.allowCrossStore) {
      throw new BusinessException({
        message: '接手美容师与离职美容师不在同一门店，需显式确认跨店交接',
        errorCode: HANDOVER_ERRORS.CROSS_STORE_CONFIRM_REQUIRED,
      });
    }

    const steps: HandoverStepResult[] = [];
    const runStep = async (
      step: string,
      fn: () => Promise<{ count: number; detail?: Record<string, number | string | boolean> }>,
    ) => {
      try {
        const { count, detail } = await fn();
        steps.push({ step, ok: true, count, ...(detail ? { detail } : {}) });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.error(`离职交接步骤失败 step=${step}: ${message}`);
        steps.push({ step, ok: false, count: 0, error: message });
      }
    };

    if (ctx.leavingStaff && ctx.migrators.channelBinding) {
      await runStep('channelBindings', () =>
        this.migrateChannelBindings(ctx, input.allowCrossStore === true),
      );
    }
    if (ctx.leavingEmployee && ctx.migrators.contactOwner) {
      await runStep('contacts', () => this.migrateContacts(ctx));
    }
    if (ctx.leavingEmployee && ctx.migrators.advisorAssignment) {
      await runStep('advisorAssignments', () => this.migrateAdvisorAssignments(ctx));
    }
    if ((ctx.leavingStaff || ctx.leavingEmployee) && ctx.migrators.copilotTasks) {
      await runStep('copilotTasks', () => this.migrateCopilotTasks(ctx));
    }
    await runStep('deactivate', () => this.deactivateLeaving(ctx));

    const failedCount = steps.filter((s) => !s.ok).length;
    const summary = {
      channelBindingsMigrated: steps.find((s) => s.step === 'channelBindings')?.count ?? 0,
      contactsReassigned: steps.find((s) => s.step === 'contacts')?.count ?? 0,
      advisorAssignmentsRevoked: Number(
        steps.find((s) => s.step === 'advisorAssignments')?.detail?.revoked ?? 0,
      ),
      advisorAssignmentsCreated: Number(
        steps.find((s) => s.step === 'advisorAssignments')?.detail?.created ?? 0,
      ),
      copilotTasksMigrated: steps.find((s) => s.step === 'copilotTasks')?.count ?? 0,
      storeStaffDeactivated: Boolean(
        steps.find((s) => s.step === 'deactivate')?.detail?.storeStaffDeactivated,
      ),
      employeeDeactivated: Boolean(
        steps.find((s) => s.step === 'deactivate')?.detail?.employeeDeactivated,
      ),
      failedCount,
    };

    await this.eventService.emit({
      type: 'channel.beautician_handover',
      source: 'system',
      payload: {
        adminId,
        storeStaffId: ctx.leavingStaff?.id,
        employeeId: ctx.leavingEmployee?.id,
        targetStoreStaffId: ctx.targetStaff?.id,
        targetEmployeeId: ctx.targetEmployee?.id,
        allowCrossStore: input.allowCrossStore === true,
        migrators: ctx.migrators as unknown as Record<string, unknown>,
        steps: steps as unknown as Array<Record<string, unknown>>,
        failedCount,
      },
    });
    this.logger.log(
      `离职交接执行: admin=${adminId} staff=${ctx.leavingStaff?.id ?? '-'} employee=${ctx.leavingEmployee?.id ?? '-'} targetStaff=${ctx.targetStaff?.id ?? '-'} targetEmployee=${ctx.targetEmployee?.id ?? '-'} failed=${failedCount}`,
    );

    return {
      leaving: { storeStaff: ctx.leavingStaff, employee: ctx.leavingEmployee },
      target: { storeStaff: ctx.targetStaff, employee: ctx.targetEmployee },
      steps,
      summary,
      ok: failedCount === 0,
    };
  }

  // ─── 上下文解析与校验 ────────────────────────────────────────────

  private async resolveContext(input: BeauticianHandoverInput): Promise<SubjectContext> {
    if (!input.storeStaffId && !input.employeeId) {
      throw new BusinessException({
        message: '请选择离职美容师或离职企微成员',
        errorCode: HANDOVER_ERRORS.SUBJECT_MISSING,
      });
    }

    const [leavingStaffRaw, leavingEmployeeRaw, targetStaffRaw, targetEmployeeRaw] =
      await Promise.all([
        input.storeStaffId
          ? this.prisma.storeStaff.findUnique({
              where: { id: input.storeStaffId },
              select: {
                id: true,
                externalId: true,
                name: true,
                storeId: true,
                employeeId: true,
                isActive: true,
              },
            })
          : Promise.resolve(null),
        input.employeeId
          ? this.prisma.employee.findUnique({
              where: { id: input.employeeId },
              select: {
                id: true,
                name: true,
                wecomUserid: true,
                personExtId: true,
                phone: true,
                isActive: true,
              },
            })
          : Promise.resolve(null),
        input.targetStoreStaffId
          ? this.prisma.storeStaff.findUnique({
              where: { id: input.targetStoreStaffId },
              select: {
                id: true,
                externalId: true,
                name: true,
                storeId: true,
                employeeId: true,
                isActive: true,
                store: { select: { id: true, dealer: { select: { externalId: true } } } },
              },
            })
          : Promise.resolve(null),
        input.targetEmployeeId
          ? this.prisma.employee.findUnique({
              where: { id: input.targetEmployeeId },
              select: { id: true, name: true, isActive: true },
            })
          : Promise.resolve(null),
      ]);

    if (input.storeStaffId && !leavingStaffRaw) {
      throw new BusinessException({
        message: '离职美容师不存在',
        errorCode: HANDOVER_ERRORS.STAFF_NOT_FOUND,
      });
    }
    if (input.employeeId && !leavingEmployeeRaw) {
      throw new BusinessException({
        message: '离职企微成员不存在',
        errorCode: HANDOVER_ERRORS.EMPLOYEE_NOT_FOUND,
      });
    }
    if (input.targetStoreStaffId) {
      if (!targetStaffRaw?.isActive) {
        throw new BusinessException({
          message: '接手美容师不存在或已停用',
          errorCode: HANDOVER_ERRORS.TARGET_INVALID,
        });
      }
      if (targetStaffRaw.id === input.storeStaffId) {
        throw new BusinessException({
          message: '接手美容师不能是离职美容师本人',
          errorCode: HANDOVER_ERRORS.TARGET_SAME_AS_LEAVING,
        });
      }
    }
    const resolvedTargetEmployeeRaw =
      targetEmployeeRaw ??
      (input.targetEmployeeId == null && targetStaffRaw?.employeeId
        ? await this.prisma.employee.findUnique({
            where: { id: targetStaffRaw.employeeId },
            select: { id: true, name: true, isActive: true },
          })
        : null);
    if (resolvedTargetEmployeeRaw) {
      if (!resolvedTargetEmployeeRaw.isActive) {
        throw new BusinessException({
          message: '接手企微成员不存在或已停用',
          errorCode: HANDOVER_ERRORS.TARGET_INVALID,
        });
      }
      if (resolvedTargetEmployeeRaw.id === input.employeeId) {
        throw new BusinessException({
          message: '接手企微成员不能是离职企微成员本人',
          errorCode: HANDOVER_ERRORS.TARGET_SAME_AS_LEAVING,
        });
      }
    }

    const leavingStaff = leavingStaffRaw
      ? {
          id: leavingStaffRaw.id,
          externalId: leavingStaffRaw.externalId,
          name: leavingStaffRaw.name,
          storeId: leavingStaffRaw.storeId,
          employeeId: leavingStaffRaw.employeeId,
        }
      : null;
    const leavingEmployee = leavingEmployeeRaw
      ? {
          id: leavingEmployeeRaw.id,
          name: leavingEmployeeRaw.name,
          wecomUserid: leavingEmployeeRaw.wecomUserid,
          personExtId: leavingEmployeeRaw.personExtId,
          phone: leavingEmployeeRaw.phone,
        }
      : null;
    const targetStaff = targetStaffRaw
      ? {
          id: targetStaffRaw.id,
          externalId: targetStaffRaw.externalId,
          name: targetStaffRaw.name,
          storeId: targetStaffRaw.storeId,
          employeeId: targetStaffRaw.employeeId,
          storeDealerExternalId: targetStaffRaw.store?.dealer?.externalId ?? null,
        }
      : null;
    const targetEmployee = resolvedTargetEmployeeRaw
      ? { id: resolvedTargetEmployeeRaw.id, name: resolvedTargetEmployeeRaw.name }
      : null;

    // 离职身份覆盖的美容师外部 id：离职 StoreStaff + 离职 Employee 配对的全部 StoreStaff
    const externalIds = new Set<number>();
    if (leavingStaff) externalIds.add(leavingStaff.externalId);
    if (leavingEmployee) {
      const paired = await this.prisma.storeStaff.findMany({
        where: { employeeId: leavingEmployee.id },
        select: { externalId: true },
      });
      for (const row of paired) externalIds.add(row.externalId);
    }
    const beauticianExternalIds = [...externalIds];

    const leavingStaffAccountIds = await this.resolveRelatedStaffAccountIds(
      leavingEmployee,
      beauticianExternalIds,
    );

    return {
      leavingStaff,
      leavingEmployee,
      targetStaff,
      targetEmployee,
      beauticianExternalIds,
      leavingStaffAccountIds,
      migrators: resolveMigrators(input.migrators),
    };
  }

  /** 离职身份对应的 StaffAccount（待办 staffAccountId 域）：expert extId / 企微/主档/手机号 */
  private async resolveRelatedStaffAccountIds(
    employee: SubjectContext['leavingEmployee'],
    externalIds: number[],
  ): Promise<string[]> {
    const or: Prisma.StaffAccountWhereInput[] = [];
    if (externalIds.length > 0) {
      or.push({ staffExtId: { in: externalIds } });
      for (const extId of externalIds) {
        or.push({ identities: { array_contains: { type: 'expert', extId } } });
      }
    }
    if (employee) {
      if (employee.wecomUserid) or.push({ wecomUserid: employee.wecomUserid });
      if (employee.personExtId != null) or.push({ personExtId: employee.personExtId });
      if (employee.phone) or.push({ phone: employee.phone });
    }
    if (or.length === 0) return [];
    const accounts = await this.prisma.staffAccount.findMany({
      where: { OR: or },
      select: { id: true },
    });
    return accounts.map((a) => a.id);
  }

  /** 接手身份对应的 StaffAccount（待办改派目标 staffAccountId） */
  private async resolveTargetStaffAccountId(ctx: SubjectContext): Promise<string | null> {
    const externalIds: number[] = [];
    if (ctx.targetStaff) externalIds.push(ctx.targetStaff.externalId);
    const employeeId = ctx.targetEmployee?.id ?? null;
    if (employeeId) {
      const paired = await this.prisma.storeStaff.findMany({
        where: { employeeId },
        select: { externalId: true },
      });
      for (const row of paired) externalIds.push(row.externalId);
    }

    const or: Prisma.StaffAccountWhereInput[] = [];
    if (externalIds.length > 0) {
      or.push({ staffExtId: { in: externalIds } });
      for (const extId of externalIds) {
        or.push({ identities: { array_contains: { type: 'expert', extId } } });
      }
    }
    if (employeeId) {
      const emp = await this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: { wecomUserid: true, personExtId: true, phone: true },
      });
      if (emp?.wecomUserid) or.push({ wecomUserid: emp.wecomUserid });
      if (emp?.personExtId != null) or.push({ personExtId: emp.personExtId });
      if (emp?.phone) or.push({ phone: emp.phone });
    }
    if (or.length === 0) return null;
    const accounts = await this.prisma.staffAccount.findMany({
      where: { OR: or },
      select: { id: true, isActive: true },
      orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
    });
    return accounts[0]?.id ?? null;
  }

  private buildLeavingTaskWhere(ctx: SubjectContext): Prisma.CopilotTaskWhereInput {
    const or: Prisma.CopilotTaskWhereInput[] = [];
    if (ctx.beauticianExternalIds.length > 0) {
      or.push({ beauticianExternalId: { in: ctx.beauticianExternalIds } });
    }
    if (ctx.leavingEmployee) {
      or.push({ assigneeId: ctx.leavingEmployee.id });
    }
    if (ctx.leavingStaffAccountIds.length > 0) {
      or.push({ staffAccountId: { in: ctx.leavingStaffAccountIds } });
    }
    return { status: 'PENDING', OR: or.length > 0 ? or : [{ id: '__none__' }] };
  }

  private countLeavingTasks(ctx: SubjectContext): Promise<number> {
    if (
      ctx.beauticianExternalIds.length === 0 &&
      !ctx.leavingEmployee &&
      ctx.leavingStaffAccountIds.length === 0
    ) {
      return Promise.resolve(0);
    }
    return this.prisma.copilotTask.count({ where: this.buildLeavingTaskWhere(ctx) });
  }

  private async aggregateUnsettledProfitSharing(ctx: SubjectContext) {
    const where: Prisma.ProfitSharingLedgerWhereInput = {
      status: 'PENDING',
      ...(ctx.beauticianExternalIds.length > 0
        ? { beauticianExternalId: { in: ctx.beauticianExternalIds } }
        : { id: '__none__' }),
    };
    const agg = await this.prisma.profitSharingLedger.aggregate({
      where,
      _count: { _all: true },
      _sum: { beauticianAmountFen: true },
    });
    return {
      unsettledCount: agg._count._all,
      unsettledAmountFen: agg._sum.beauticianAmountFen ?? 0,
      note: '离职者未结美容师分账原样保留给本人，不自动迁移/重算；请由管理端线下批次处理',
    };
  }

  private async aggregateStaffPoints(ctx: SubjectContext) {
    if (ctx.beauticianExternalIds.length === 0) {
      return { accountCount: 0, balance: 0 };
    }
    const agg = await this.prisma.staffPointsAccount.aggregate({
      where: {
        identityType: 'expert',
        identityExtId: { in: ctx.beauticianExternalIds },
      },
      _count: { _all: true },
      _sum: { balance: true },
    });
    return {
      accountCount: agg._count._all,
      balance: agg._sum.balance ?? 0,
    };
  }

  private isCrossStoreRequired(ctx: SubjectContext): boolean {
    if (!ctx.targetStaff?.storeId) return false;
    const targetStoreId = ctx.targetStaff.storeId;
    if (ctx.leavingStaff?.storeId && ctx.leavingStaff.storeId !== targetStoreId) return true;
    return false;
  }

  private isReturnTasksToPool(ctx: SubjectContext): boolean {
    if (ctx.migrators.returnTasksToPool) return true;
    return !ctx.targetStaff && !ctx.targetEmployee;
  }

  private buildWarnings(ctx: SubjectContext, allowCrossStore: boolean): string[] {
    const warnings: string[] = [];
    if (ctx.leavingStaff && !ctx.targetStaff) {
      warnings.push(
        '未选择接手美容师：渠道绑定的美容师槽位将被清空（保留门店槽位，顾客后续加同店美容师企微自然绑定）。',
      );
    }
    if (this.isCrossStoreRequired(ctx)) {
      warnings.push(
        allowCrossStore
          ? '已确认跨店交接：绑定门店槽位与经销商快照将同步对齐接手美容师门店。'
          : '接手美容师与离职美容师不在同一门店，执行时需显式确认跨店交接。',
      );
    }
    if (ctx.leavingEmployee && !ctx.targetEmployee) {
      warnings.push(
        ctx.migrators.clearContactOwner
          ? '未选择接手企微成员：名下客户归属销售将置空（回到无主，任务对全员可见）。'
          : '未选择接手企微成员且未开启「归属置空」：客户归属销售保持指向离职成员，请确认是否勾选。',
      );
      warnings.push(
        ctx.migrators.advisorAssignment
          ? '未选择接手企微成员：专属顾问分配单将仅收回（REVOKED），不新建分配单。'
          : '',
      );
    }
    if (this.isReturnTasksToPool(ctx)) {
      warnings.push('待办任务将退回公共池（清空指派字段，保留门店范围）。');
    }
    if (ctx.leavingStaff && !ctx.leavingStaff.employeeId && ctx.leavingEmployee) {
      warnings.push('所选离职美容师尚未与所选企微成员配对，两套身份将分别按各自范围迁移。');
    }
    if (ctx.leavingStaff && ctx.leavingStaff.employeeId && !ctx.leavingEmployee) {
      warnings.push(
        '仅停用美容师身份：其配对企微成员仍为启用状态，客户归属与顾问分配不会自动改派。',
      );
    }
    return warnings.filter(Boolean);
  }

  // ─── 各迁移步骤 ─────────────────────────────────────────────────

  private async migrateChannelBindings(
    ctx: SubjectContext,
    allowCrossStore: boolean,
  ): Promise<{ count: number }> {
    const leaving = ctx.leavingStaff!;
    const target = ctx.targetStaff;
    const bindings = await this.prisma.channelBinding.findMany({
      where: { status: 'ACTIVE', storeStaffId: leaving.id },
      select: { id: true, userId: true, storeId: true },
    });
    if (bindings.length === 0) return { count: 0 };

    const migrated: Array<{ id: string; userId: string; storeId: string | null }> = [];
    await this.prisma.$transaction(async (tx) => {
      if (!target) {
        // 无接手人：清空美容师槽位、保留门店槽位；staffWecomAddedAt 置 null
        const res = await tx.channelBinding.updateMany({
          where: { status: 'ACTIVE', storeStaffId: leaving.id },
          data: { storeStaffId: null, staffWecomAddedAt: null },
        });
        if (res.count > 0) migrated.push(...bindings);
        return;
      }

      const targetStoreId = target.storeId;
      const alignStore = Boolean(targetStoreId);
      const toAlign = alignStore ? bindings.filter((b) => b.storeId !== targetStoreId) : [];
      if (toAlign.length > 0 && !allowCrossStore) {
        const hasRealCrossStore = toAlign.some((b) => b.storeId != null);
        if (hasRealCrossStore) {
          throw new BusinessException({
            message: '存在跨店绑定，需显式确认跨店交接',
            errorCode: HANDOVER_ERRORS.CROSS_STORE_CONFIRM_REQUIRED,
          });
        }
      }
      const alignIds = toAlign.map((b) => b.id);
      const keepIds = bindings.filter((b) => !alignIds.includes(b.id)).map((b) => b.id);

      if (alignIds.length > 0) {
        const res = await tx.channelBinding.updateMany({
          where: { id: { in: alignIds }, status: 'ACTIVE', storeStaffId: leaving.id },
          data: {
            storeStaffId: target.id,
            staffWecomAddedAt: null,
            storeId: targetStoreId,
            dealerExternalId: target.storeDealerExternalId,
          },
        });
        if (res.count > 0) {
          migrated.push(...bindings.filter((b) => alignIds.includes(b.id)));
        }
      }
      if (keepIds.length > 0) {
        const res = await tx.channelBinding.updateMany({
          where: { id: { in: keepIds }, status: 'ACTIVE', storeStaffId: leaving.id },
          data: { storeStaffId: target.id, staffWecomAddedAt: null },
        });
        if (res.count > 0) {
          migrated.push(...bindings.filter((b) => keepIds.includes(b.id)));
        }
      }
    });

    // 事件 best-effort（事务外）：接手人为空时不发（不谎报绑定了新美容师）
    if (target) {
      for (const b of migrated) {
        const finalStoreId = target.storeId ?? b.storeId;
        await this.eventService.emit({
          type: 'channel.beautician_bound',
          source: 'system',
          userId: b.userId,
          payload: {
            bindingId: b.id,
            storeStaffId: target.id,
            employeeId: target.employeeId ?? undefined,
            storeId: finalStoreId ?? undefined,
            source: HANDOVER_BOUND_SOURCE,
            previousStoreStaffId: leaving.id,
          },
        });
      }
    }
    return { count: migrated.length };
  }

  private async migrateContacts(ctx: SubjectContext): Promise<{ count: number }> {
    const leaving = ctx.leavingEmployee!;
    if (ctx.targetEmployee) {
      const res = await this.prisma.contact.updateMany({
        where: { ownerEmployeeId: leaving.id },
        data: { ownerEmployeeId: ctx.targetEmployee.id },
      });
      return { count: res.count };
    }
    if (ctx.migrators.clearContactOwner) {
      const res = await this.prisma.contact.updateMany({
        where: { ownerEmployeeId: leaving.id },
        data: { ownerEmployeeId: null },
      });
      return { count: res.count };
    }
    return { count: 0 };
  }

  private async migrateAdvisorAssignments(
    ctx: SubjectContext,
  ): Promise<{ count: number; detail: Record<string, number> }> {
    const leaving = ctx.leavingEmployee!;
    const target = ctx.targetEmployee;
    const now = new Date();
    let revoked = 0;
    let created = 0;

    await this.prisma.$transaction(async (tx) => {
      const active = await tx.advisorAssignment.findMany({
        where: { employeeId: leaving.id, status: 'ACTIVE' },
        select: { id: true, subjectType: true, subjectId: true },
      });
      if (active.length === 0) return;
      const res = await tx.advisorAssignment.updateMany({
        where: { id: { in: active.map((a) => a.id) }, status: 'ACTIVE' },
        data: { status: 'REVOKED', endedAt: now, endedReason: 'ADVISOR_INACTIVE' },
      });
      revoked = res.count;
      if (target) {
        for (const a of active) {
          await tx.advisorAssignment.create({
            data: {
              subjectType: a.subjectType,
              subjectId: a.subjectId,
              employeeId: target.id,
              status: 'ACTIVE',
              source: 'ADMIN',
              reason: 'REASSIGN',
            },
          });
          created += 1;
        }
      }
    });

    return { count: revoked, detail: { revoked, created } };
  }

  private async migrateCopilotTasks(ctx: SubjectContext): Promise<{ count: number }> {
    const where = this.buildLeavingTaskWhere(ctx);
    const toPool = this.isReturnTasksToPool(ctx);
    if (toPool) {
      const res = await this.prisma.copilotTask.updateMany({
        where,
        data: { staffAccountId: null, beauticianExternalId: null, assigneeId: null },
      });
      return { count: res.count };
    }

    const targetStaffAccountId = await this.resolveTargetStaffAccountId(ctx);
    const res = await this.prisma.copilotTask.updateMany({
      where,
      data: {
        staffAccountId: targetStaffAccountId,
        beauticianExternalId: ctx.targetStaff?.externalId ?? null,
        assigneeId: ctx.targetEmployee?.id ?? null,
      },
    });
    return { count: res.count };
  }

  /** 停用离职身份（幂等；不改 PersonExtId 等旧键） */
  private async deactivateLeaving(
    ctx: SubjectContext,
  ): Promise<{ count: number; detail: Record<string, boolean> }> {
    let storeStaffDeactivated = false;
    let employeeDeactivated = false;
    if (ctx.leavingStaff) {
      const res = await this.prisma.storeStaff.updateMany({
        where: { id: ctx.leavingStaff.id, isActive: true },
        data: { isActive: false },
      });
      storeStaffDeactivated = res.count > 0;
    }
    if (ctx.leavingEmployee) {
      const res = await this.prisma.employee.updateMany({
        where: { id: ctx.leavingEmployee.id, isActive: true },
        data: { isActive: false },
      });
      employeeDeactivated = res.count > 0;
    }
    return {
      count: Number(storeStaffDeactivated) + Number(employeeDeactivated),
      detail: { storeStaffDeactivated, employeeDeactivated },
    };
  }
}
