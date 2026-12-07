import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import type {
  StaffCompleteTaskInput,
  StaffCreateTaskInput,
  StaffRescheduleTaskInput,
  StaffTaskListQuery,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { StaffAiTextService } from './staff-ai-text.service';
import { StaffTaskScopeService } from './staff-task-scope.service';
import { StaffAgentAuditService } from './staff-agent-audit.service';
import type { StaffIdentity } from '../staff.tokens';

/** 任务视图（返回给 staffapp，不泄手机号等敏感字段） */
function toView(t: {
  id: string;
  title: string | null;
  taskType: string;
  status: string;
  sourceType: string | null;
  sourceId: string | null;
  subjectType: string;
  subjectRef: string | null;
  priority: number;
  triggerAt: Date;
  doneAt: Date | null;
  outcome: string | null;
  actionKey: string | null;
  actionParams: Prisma.JsonValue | null;
  payload: Prisma.JsonValue | null;
  staffAccountId: string | null;
  beauticianExternalId: number | null;
  dealerExternalId: number | null;
  storeId: string | null;
  userId: string | null;
  contactId: string | null;
}) {
  return {
    id: t.id,
    title: t.title,
    taskType: t.taskType,
    status: t.status,
    sourceType: t.sourceType,
    sourceId: t.sourceId,
    subjectType: t.subjectType,
    subjectRef: t.subjectRef,
    priority: t.priority,
    triggerAt: t.triggerAt.toISOString(),
    doneAt: t.doneAt?.toISOString() ?? null,
    outcome: t.outcome,
    actionKey: t.actionKey,
    actionParams: t.actionParams,
    payload: t.payload,
    staffAccountId: t.staffAccountId,
    beauticianExternalId: t.beauticianExternalId,
    dealerExternalId: t.dealerExternalId,
    storeId: t.storeId,
    userId: t.userId,
    contactId: t.contactId,
  };
}

const TASK_SELECT = {
  id: true,
  title: true,
  taskType: true,
  status: true,
  sourceType: true,
  sourceId: true,
  subjectType: true,
  subjectRef: true,
  priority: true,
  triggerAt: true,
  doneAt: true,
  outcome: true,
  actionKey: true,
  actionParams: true,
  payload: true,
  staffAccountId: true,
  beauticianExternalId: true,
  dealerExternalId: true,
  storeId: true,
  userId: true,
  contactId: true,
} satisfies Prisma.CopilotTaskSelect;

/**
 * 员工端任务面（拆分方案 §4.2 / D1 item 4）：
 * GET /tasks、GET /tasks/:id、POST /tasks/:id/complete|reschedule|script、
 * POST /tasks、POST /tasks/:id/urge、GET /stats。
 * 所有查询/写入都过 StaffTaskScopeService 范围（STORE/SELF 本店本人；DEALER/HQ 辖区），
 * 越权任务按 404 处理（不泄露存在性，总纲 M2「越权拒答」）。
 */
@Injectable()
export class StaffTasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: StaffTaskScopeService,
    private readonly ai: StaffAiTextService,
    private readonly audit: StaffAgentAuditService,
  ) {}

  async list(staff: StaffIdentity, query: StaffTaskListQuery) {
    const tasks = await this.prisma.copilotTask.findMany({
      where: this.scope.with(staff, query.status ? { status: query.status } : {}),
      orderBy: [{ priority: 'desc' }, { triggerAt: 'asc' }],
      take: query.limit,
      select: TASK_SELECT,
    });
    return tasks.map(toView);
  }

  async get(staff: StaffIdentity, id: string) {
    const task = await this.prisma.copilotTask.findFirst({
      where: this.scope.with(staff, { id }),
      select: TASK_SELECT,
    });
    if (!task) throw new NotFoundException('任务不存在');
    return toView(task);
  }

  /** 登记结果（未接通/已联系/有意向/已复购），仅 PENDING 可流转 */
  async complete(staff: StaffIdentity, id: string, input: StaffCompleteTaskInput) {
    const task = await this.get(staff, id);
    if (task.status !== 'PENDING') throw new ForbiddenException('任务已处理');
    const { count } = await this.prisma.copilotTask.updateMany({
      where: { id, status: 'PENDING' },
      data: {
        status: 'DONE',
        outcome: input.outcome,
        doneAt: new Date(),
        handledBy: `staff:${staff.accountId}`,
        ...(input.note
          ? {
              payload: {
                ...((task.payload as object) ?? {}),
                note: input.note,
              } as Prisma.InputJsonValue,
            }
          : {}),
      },
    });
    if (count === 0) throw new NotFoundException('任务不存在或已处理');
    return this.get(staff, id);
  }

  /** 改期：只动 triggerAt，范围校验先于写入；payload 合并保留话术缓存 */
  async reschedule(staff: StaffIdentity, id: string, input: StaffRescheduleTaskInput) {
    const task = await this.get(staff, id);
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    await this.prisma.copilotTask.update({
      where: { id },
      data: {
        triggerAt: input.triggerAt,
        payload: {
          ...payload,
          ...(input.reason ? { rescheduleReason: input.reason } : {}),
        } as Prisma.InputJsonValue,
      },
    });
    return this.get(staff, id);
  }

  /**
   * 生成回访话术（staff_script 场景）：点开任务卡才生成，生成后缓存在任务 payload.suggestText。
   * 模型故障退模板文案；命中缓存不再调模型（拆分方案 §4.3 通用约定）。
   */
  async script(staff: StaffIdentity, id: string) {
    const task = await this.get(staff, id);
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    if (typeof payload.suggestText === 'string' && payload.suggestText.trim()) {
      return { script: payload.suggestText, cached: true, degraded: false };
    }
    const fallback = `${task.title ?? '顾客跟进'}：您好，想跟您确认一下最近的使用感受，有需要随时找我。`;
    const built = await this.ai.generate({
      sceneKey: 'staff_script',
      staff,
      systemPrompt:
        '你是门店美容师的回访助手。写一段 80 字以内的中文回访话术，礼貌、具体、不承诺疗效、不索要隐私信息。只依据给定的任务标题。',
      userContent: JSON.stringify({
        title: task.title,
        taskType: task.taskType,
        subjectType: task.subjectType,
      }),
      fallbackText: fallback,
      refType: 'copilotTask',
      refId: id,
    });
    await this.prisma.copilotTask.update({
      where: { id },
      data: { payload: { ...payload, suggestText: built.text } as Prisma.InputJsonValue },
    });
    return { script: built.text, cached: false, degraded: built.degraded };
  }

  /** 手建任务（店长/经销商派活）：范围标记不取客户端，恒按会话范围落库（§7 安全） */
  async create(staff: StaffIdentity, input: StaffCreateTaskInput) {
    if (staff.scope === 'SELF') throw new ForbiddenException('本人身份不可派单');
    const dealerExternalId =
      staff.scope === 'HQ' ? (input.dealerExternalId ?? null) : staff.dealerId;
    const data: Prisma.CopilotTaskUncheckedCreateInput = {
      surface: 'STAFFAPP',
      taskType: input.taskType,
      status: 'PENDING',
      sourceType: 'STAFF_MANUAL',
      sourceId: null,
      title: input.title,
      triggerAt: input.triggerAt ?? new Date(),
      subjectType: input.subjectType,
      subjectRef: input.subjectRef ?? null,
      priority: input.priority,
      actionKey: input.actionKey ?? null,
      payload: {
        note: input.note ?? null,
        createdByStaff: staff.accountId,
      } as Prisma.InputJsonValue,
      dealerExternalId,
      dealerPath: dealerExternalId
        ? ([dealerExternalId] as Prisma.InputJsonValue)
        : Prisma.JsonNull,
      storeId: input.storeId ?? null,
      staffAccountId: input.staffAccountId ?? null,
      beauticianExternalId: input.beauticianExternalId ?? null,
      userId: input.userId ?? null,
    };
    const task = await this.prisma.copilotTask.create({ data, select: TASK_SELECT });
    void this.audit
      .recordRun({
        staff,
        sceneKey: 'staff_task_create',
        status: 'SUCCESS',
        latencyMs: 0,
        resultSummary: `手建任务 ${task.id}`,
        refType: 'copilotTask',
        refId: task.id,
      })
      .catch(() => undefined);
    return toView(task);
  }

  /** 催办（店长/经销商）：提优先级 + 记录催办次数，不改任务结果 */
  async urge(staff: StaffIdentity, id: string, note?: string) {
    if (staff.scope === 'SELF') throw new ForbiddenException('本人身份不可催办');
    const task = await this.get(staff, id);
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    const urgeCount = (typeof payload.urgeCount === 'number' ? payload.urgeCount : 0) + 1;
    await this.prisma.copilotTask.update({
      where: { id },
      data: {
        priority: Math.min(100, task.priority + 10),
        payload: {
          ...payload,
          urgeCount,
          lastUrgedAt: new Date().toISOString(),
          lastUrgedBy: staff.accountId,
          ...(note ? { urgeNote: note } : {}),
        } as Prisma.InputJsonValue,
      },
    });
    return this.get(staff, id);
  }

  /** 汇总：按员工、门店、辖区（dealerExternalId）三维度 + 状态（拆分方案 §4.2） */
  async stats(staff: StaffIdentity) {
    const where = this.scope.with(staff);
    const [byStatus, byStaff, byStore, byDealer, total] = await Promise.all([
      this.prisma.copilotTask.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.copilotTask.groupBy({ by: ['staffAccountId'], where, _count: { _all: true } }),
      this.prisma.copilotTask.groupBy({ by: ['storeId'], where, _count: { _all: true } }),
      this.prisma.copilotTask.groupBy({ by: ['dealerExternalId'], where, _count: { _all: true } }),
      this.prisma.copilotTask.count({ where }),
    ]);
    return {
      total,
      byStatus: byStatus.map((r) => ({ status: r.status, count: r._count._all })),
      byStaff: byStaff.map((r) => ({ staffAccountId: r.staffAccountId, count: r._count._all })),
      byStore: byStore.map((r) => ({ storeId: r.storeId, count: r._count._all })),
      byDealer: byDealer.map((r) => ({
        dealerExternalId: r.dealerExternalId,
        count: r._count._all,
      })),
    };
  }
}
