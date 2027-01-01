import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import {
  ORG_PROJECTION_APPLIED_AT_KEY,
  ORG_PROJECTION_APPLIED_FULL_KEY,
  ORG_PROJECTION_APPLIED_REVISION_KEY,
  type OrgProjectionMember,
  type OrgProjectionPayload,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';

/** 已应用 revision 的持久化键（SystemSetting；内部状态，不进平台参数目录） */
export const ORG_PROJECTION_REVISION_KEY = ORG_PROJECTION_APPLIED_REVISION_KEY;
const ORG_PROJECTION_SETTING_GROUP = 'org_projection';

export interface OrgProjectionConflict {
  table: 'employees' | 'channel_store_staff';
  key: string;
  status: 'no_match' | 'conflict';
  reason: string;
}

export interface OrgProjectionOutcome {
  revision: string;
  /** 版本旧于已应用版本 → 跳过（幂等）；同 revision 分片须全部应用 */
  skipped?: 'STALE_REVISION';
  full: boolean;
  employees: { created: number; updated: number; deactivated: number };
  storeStaff: { updated: number; deactivated: number; paired: number; notFound: number };
  /** 人工冲突/未匹配清单（不猜，返回并告警，供排查） */
  conflicts: OrgProjectionConflict[];
}

/** revision 单调比较：纯数字按 BigInt，其余按字典序 */
export function compareOrgProjectionRevisions(a: string, b: string): number {
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
    const x = BigInt(a);
    const y = BigInt(b);
    return x === y ? 0 : x < y ? -1 : 1;
  }
  return a === b ? 0 : a < b ? -1 : 1;
}

function emptyOutcome(revision: string, full: boolean): OrgProjectionOutcome {
  return {
    revision,
    full,
    employees: { created: 0, updated: 0, deactivated: 0 },
    storeStaff: { updated: 0, deactivated: 0, paired: 0, notFound: 0 },
    conflicts: [],
  };
}

/** wecomDeptIds → Employee.wecomDeptId：仅唯一且可解析为整数时取（多部门无法判定最深者，不猜） */
function singleDeptId(wecomDeptIds: string[]): number | null {
  if (wecomDeptIds.length !== 1) return null;
  const parsed = Number(wecomDeptIds[0]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

interface EmployeeRow {
  id: string;
  personExtId: number | null;
  wecomUserid: string;
  phone: string | null;
  isActive: boolean;
}

/**
 * 组织人员主数据收口 P1：消费 mono `org.projection` 投影事件。
 *
 * 口径（owner 拍板）：
 * - Mono 是组织/人员唯一真理源；personExtId(base_person.id) 是跨系统主键；
 * - employees：按 personExtId → 唯一 wecomUserid → 唯一 phone 命中，仅更新 mono 管辖字段
 *   （name/phone/wecomUserid/personExtId/title/wecomDeptId/isActive），
 *   **绝不覆盖**本地顾问属性（bio/skills/sort/maxActiveCustomers/acceptingNew/qrUrl/
 *   contactWayConfigId/pluginConfigId/avatar）；无命中但有 wecomUserid 则创建投影；
 *   无 wecomUserid 且无法匹配 → 进人工冲突清单不猜；status=0 → isActive=false 软停用
 *   （不删除，不迁移 Contact/Advisor 等引用；离职交接仍走 BeauticianHandoverService）。
 * - channel_store_staff：按 expertExtIds 匹配 externalId，更新 personExtId/wecomUserid/isActive；
 *   门店归属不强行改（沿用「在职门店不可变」护栏口径，差异记冲突）；
 *   employeeId 空且员工唯一未占用时直接写入配对，**不覆盖已有配对（含 MANUAL）**；
 *   冲突/占用进未匹配清单。
 * - 幂等：仅 revision < 已应用版本跳过；同一批次的多个分片共享同一 revision
 *   （eventId=org-proj:<revision>:<chunk>），同 revision 必须全部应用（重复同片依靠
 *   成员 upsert 幂等 + inbox eventId 去重）；已应用版本只在 revision > 已应用时更新，
 *   持久化到 SystemSetting。
 * - full=true：仅处理显式列出成员，不删除/不停用未列出者，仅记日志。
 */
@Injectable()
export class OrgProjectionService {
  private readonly logger = new Logger(OrgProjectionService.name);

  constructor(private readonly prisma: PrismaService) {}

  async applyProjection(payload: OrgProjectionPayload): Promise<OrgProjectionOutcome> {
    const applied = await this.readAppliedRevision();
    const revisionCmp = applied ? compareOrgProjectionRevisions(payload.revision, applied) : 1;
    // 仅旧版本跳过；同 revision 允许继续应用（mono 同批次按 ≤200 分片共享 revision）
    if (applied && revisionCmp < 0) {
      this.logger.debug(
        `org.projection 跳过：revision=${payload.revision} 已应用=${applied}（STALE_REVISION）`,
      );
      return { ...emptyOutcome(payload.revision, payload.full), skipped: 'STALE_REVISION' };
    }

    const outcome = emptyOutcome(payload.revision, payload.full);
    if (payload.full) {
      const activeEmployees = await this.prisma.employee.count({ where: { isActive: true } });
      this.logger.log(
        `org.projection full=true：显式列出 ${payload.members.length} 人；未列出者不删除/不停用（当前在职员工 ${activeEmployees}）`,
      );
    }

    /** 本轮已配走员工（防同投影内多条美容师争同一员工） */
    const pairedEmployeeIds = new Set<string>();
    for (const member of payload.members) {
      const employeeId = await this.upsertEmployee(member, outcome);
      await this.syncStoreStaff(member, employeeId, outcome, pairedEmployeeIds);
    }

    // 只在 revision 严格更新时推进已应用版本（同 revision 分片不重复写）
    if (!applied || revisionCmp > 0) {
      await this.saveAppliedRevision(payload.revision);
    }
    // P1：记录最近到达时间与是否全量（供就绪度/stale 判定；同 revision 重复到达也刷新时间）
    await this.recordAppliedState(payload);
    if (outcome.conflicts.length > 0) {
      this.logger.warn(
        `org.projection revision=${payload.revision} 人工冲突/未匹配 ${outcome.conflicts.length} 条：` +
          outcome.conflicts
            .slice(0, 10)
            .map((c) => `${c.table}:${c.key}:${c.reason}`)
            .join(' | '),
      );
    }
    this.logger.log(
      `org.projection 应用完成 revision=${payload.revision} full=${payload.full} ` +
        `employees(created=${outcome.employees.created},updated=${outcome.employees.updated},deactivated=${outcome.employees.deactivated}) ` +
        `storeStaff(updated=${outcome.storeStaff.updated},deactivated=${outcome.storeStaff.deactivated},paired=${outcome.storeStaff.paired},notFound=${outcome.storeStaff.notFound}) ` +
        `conflicts=${outcome.conflicts.length}`,
    );
    return outcome;
  }

  private async readAppliedRevision(): Promise<string | null> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: ORG_PROJECTION_REVISION_KEY },
      select: { value: true },
    });
    return row?.value ?? null;
  }

  private async saveAppliedRevision(revision: string): Promise<void> {
    await this.prisma.systemSetting.upsert({
      where: { key: ORG_PROJECTION_REVISION_KEY },
      create: {
        key: ORG_PROJECTION_REVISION_KEY,
        value: revision,
        group: ORG_PROJECTION_SETTING_GROUP,
      },
      update: { value: revision },
    });
  }

  /** 记录最近一次投影到达时间与 full 标记（SystemSetting 内部键，不进平台参数目录） */
  private async recordAppliedState(payload: OrgProjectionPayload): Promise<void> {
    const at = new Date().toISOString();
    const full = String(payload.full);
    await this.prisma.systemSetting.upsert({
      where: { key: ORG_PROJECTION_APPLIED_AT_KEY },
      create: {
        key: ORG_PROJECTION_APPLIED_AT_KEY,
        value: at,
        group: ORG_PROJECTION_SETTING_GROUP,
      },
      update: { value: at },
    });
    await this.prisma.systemSetting.upsert({
      where: { key: ORG_PROJECTION_APPLIED_FULL_KEY },
      create: {
        key: ORG_PROJECTION_APPLIED_FULL_KEY,
        value: full,
        group: ORG_PROJECTION_SETTING_GROUP,
      },
      update: { value: full },
    });
  }

  /** employees 投影 upsert；返回可用员工 id（冲突/无法匹配返回 null） */
  private async upsertEmployee(
    member: OrgProjectionMember,
    outcome: OrgProjectionOutcome,
  ): Promise<string | null> {
    const select = {
      id: true,
      personExtId: true,
      wecomUserid: true,
      phone: true,
      isActive: true,
    } as const;
    let existing: EmployeeRow | null = null;

    if (member.personExtId != null) {
      existing = await this.prisma.employee.findFirst({
        where: { personExtId: member.personExtId },
        select,
        orderBy: { createdAt: 'asc' },
      });
    }
    if (!existing && member.wecomUserid) {
      existing = await this.prisma.employee.findUnique({
        where: { wecomUserid: member.wecomUserid },
        select,
      });
    }
    if (!existing && member.phone) {
      const matches = await this.prisma.employee.findMany({
        where: { phone: member.phone },
        select,
        orderBy: { createdAt: 'asc' },
      });
      if (matches.length > 1) {
        outcome.conflicts.push({
          table: 'employees',
          key: `phone=${member.phone}`,
          status: 'conflict',
          reason: `手机号命中 ${matches.length} 个员工（歧义，不猜）`,
        });
        return null;
      }
      existing = matches[0] ?? null;
    }

    if (!existing) {
      if (!member.wecomUserid) {
        outcome.conflicts.push({
          table: 'employees',
          key: `personExtId=${member.personExtId ?? ''}`,
          status: 'no_match',
          reason: '无命中员工且无 wecomUserid，无法创建员工投影（不猜）',
        });
        return null;
      }
      try {
        const created = await this.prisma.employee.create({
          data: {
            name: member.name,
            wecomUserid: member.wecomUserid,
            phone: member.phone,
            title: member.title,
            personExtId: member.personExtId,
            wecomDeptId: singleDeptId(member.wecomDeptIds),
            isActive: member.status === 1,
          },
          select: { id: true },
        });
        outcome.employees.created++;
        return created.id;
      } catch (err) {
        if (isUniqueViolation(err)) {
          outcome.conflicts.push({
            table: 'employees',
            key: `wecom_userid=${member.wecomUserid}`,
            status: 'conflict',
            reason: 'wecomUserid 唯一约束冲突（并发/占用，不猜）',
          });
          return null;
        }
        throw err;
      }
    }

    // 主键/身份冲突不猜：本地已有不同 personExtId 或 wecomUserid 被他人占用
    if (
      member.personExtId != null &&
      existing.personExtId != null &&
      existing.personExtId !== member.personExtId
    ) {
      outcome.conflicts.push({
        table: 'employees',
        key: `employee=${existing.id}`,
        status: 'conflict',
        reason: `人员主键冲突：本地 personExtId=${existing.personExtId}，mono=${member.personExtId}（保留本地，不猜）`,
      });
      return null;
    }
    if (member.wecomUserid && existing.wecomUserid !== member.wecomUserid) {
      const holder = await this.prisma.employee.findUnique({
        where: { wecomUserid: member.wecomUserid },
        select: { id: true },
      });
      if (holder && holder.id !== existing.id) {
        outcome.conflicts.push({
          table: 'employees',
          key: `employee=${existing.id}`,
          status: 'conflict',
          reason: `wecomUserid=${member.wecomUserid} 已被其他员工占用（保留本地，不猜）`,
        });
        return null;
      }
    }

    // 仅更新 mono 管辖字段；本地顾问属性（bio/skills/sort/maxActiveCustomers/
    // acceptingNew/qrUrl/contactWayConfigId/pluginConfigId/avatar）一律不触碰
    const data: Prisma.EmployeeUpdateInput = {
      name: member.name,
      isActive: member.status === 1,
    };
    if (member.phone != null) data.phone = member.phone;
    if (member.wecomUserid != null) data.wecomUserid = member.wecomUserid;
    if (member.personExtId != null) data.personExtId = member.personExtId;
    if (member.title != null) data.title = member.title;
    const wecomDeptId = singleDeptId(member.wecomDeptIds);
    if (wecomDeptId != null) data.wecomDeptId = wecomDeptId;

    await this.prisma.employee.update({ where: { id: existing.id }, data });
    outcome.employees.updated++;
    if (member.status === 0) outcome.employees.deactivated++;
    return existing.id;
  }

  /** channel_store_staff 同步 + 配对直连（不覆盖已有配对；门店归属不强行改） */
  private async syncStoreStaff(
    member: OrgProjectionMember,
    employeeId: string | null,
    outcome: OrgProjectionOutcome,
    pairedEmployeeIds: Set<string>,
  ): Promise<void> {
    for (const extId of member.expertExtIds) {
      const staff = await this.prisma.storeStaff.findUnique({
        where: { externalId: extId },
        select: {
          id: true,
          externalId: true,
          storeExternalId: true,
          employeeId: true,
        },
      });
      if (!staff) {
        outcome.storeStaff.notFound++;
        outcome.conflicts.push({
          table: 'channel_store_staff',
          key: `external_id=${extId}`,
          status: 'no_match',
          reason: '美容师字典行不存在（org.projection 只更新已存在行，不新建）',
        });
        continue;
      }

      const data: Prisma.StoreStaffUncheckedUpdateInput = { isActive: member.status === 1 };
      if (member.personExtId != null) data.personExtId = member.personExtId;
      if (member.wecomUserid != null) data.wecomUserid = member.wecomUserid;

      // 门店归属差异：沿用「在职门店不可变」护栏口径，不强行改店，差异进冲突清单
      if (
        staff.storeExternalId != null &&
        member.storeExternalIds.length > 0 &&
        !member.storeExternalIds.includes(staff.storeExternalId)
      ) {
        outcome.conflicts.push({
          table: 'channel_store_staff',
          key: `external_id=${extId}`,
          status: 'conflict',
          reason: `门店归属差异：本地 storeExternalId=${staff.storeExternalId}，mono=${member.storeExternalIds.join(',')}（保留本地门店）`,
        });
      }

      let pairedNow = false;
      if (staff.employeeId) {
        // 已配对（含 MANUAL 手工配对）：保留不覆盖；与投影员工不一致时记冲突供人工确认
        if (employeeId != null && staff.employeeId !== employeeId) {
          outcome.conflicts.push({
            table: 'channel_store_staff',
            key: `external_id=${extId}`,
            status: 'conflict',
            reason: '已有配对（含手工配对）保留，不覆盖',
          });
        }
      } else if (employeeId != null && member.status === 1) {
        if (pairedEmployeeIds.has(employeeId)) {
          outcome.conflicts.push({
            table: 'channel_store_staff',
            key: `external_id=${extId}`,
            status: 'conflict',
            reason: '员工本轮已被其他美容师配对占用',
          });
        } else {
          const other = await this.prisma.storeStaff.findFirst({
            where: { employeeId, id: { not: staff.id } },
            select: { id: true },
          });
          if (other) {
            outcome.conflicts.push({
              table: 'channel_store_staff',
              key: `external_id=${extId}`,
              status: 'conflict',
              reason: '员工已被其他美容师配对占用，不猜',
            });
          } else {
            data.employeeId = employeeId;
            pairedNow = true;
          }
        }
      }

      await this.prisma.storeStaff.update({ where: { id: staff.id }, data });
      outcome.storeStaff.updated++;
      if (member.status === 0) outcome.storeStaff.deactivated++;
      if (pairedNow && employeeId) {
        outcome.storeStaff.paired++;
        pairedEmployeeIds.add(employeeId);
      }
    }
  }
}
