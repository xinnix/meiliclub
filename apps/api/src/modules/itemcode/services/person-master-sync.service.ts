import { Injectable, Logger } from '@nestjs/common';
import { PERSON_MASTER_RECONCILE_STATE_KEY, type PersonMapItem } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  buildPersonIndex,
  normalizePhone,
  normalizeWecomUserid,
  planEmployeeMatch,
  planRowToReport,
  planStaffAccountMatch,
  planStoreStaffMatch,
  type MatchPlan,
  type PersonMapping,
} from '../../../scripts/person-master-backfill';
import { ItemcodeApiError, ItemcodeClientService } from './itemcode-client.service';

/** 单轮对账结果（也用于 P1 接收 mono 增量推送时复用 reconcileItems） */
export interface PersonMasterSyncOutcome {
  /** 跳过原因（未启用 / 缺配置 / mono 接口未上线） */
  skippedReason?: string;
  pages: number;
  /** 已合并（mergedIntoId 非空）而跳过的源端条目数 */
  skippedMerged: number;
  scanned: number;
  kept: number;
  filled: number;
  ambiguous: number;
  noMatch: number;
  conflict: number;
  /** 人工清单（多命中/无命中/与本地已有值冲突，不猜） */
  manual: PersonMasterConflictRow[];
}

export interface PersonMasterConflictRow {
  table: string;
  id: string;
  key: string;
  status: 'ambiguous' | 'no_match' | 'conflict';
  reason: string;
  candidates?: number[];
}

function emptyOutcome(): PersonMasterSyncOutcome {
  return {
    pages: 0,
    skippedMerged: 0,
    scanned: 0,
    kept: 0,
    filled: 0,
    ambiguous: 0,
    noMatch: 0,
    conflict: 0,
    manual: [],
  };
}

/** 每页条数（对齐字典同步上限） */
const PERSON_MAP_PAGE_SIZE = 200;
/** 分页保险丝（200 × 200 = 4 万行封顶） */
const MAX_PERSON_MAP_PAGES = 200;

/**
 * 人员主档增量对账（组织人员主数据收口 P0；person-master-backfill 人工脚本的能力产品化）：
 * 读取 mono 的 GET /open/mall/query/person_map 分页增量，按「只补空、不覆盖、冲突进人工清单」幂等写入
 * 本地三张人员表的 person_ext_id（channel_store_staff / staff_accounts / employees），
 * 并在美容师行补空 wecom_userid。口径与脚本一致（复用其纯逻辑）：
 *   - channel_store_staff.external_id → expertIds
 *   - staff_accounts.staff_ext_id     → staffIds
 *   - employees.wecom_userid 唯一命中 → 映射 wecomUserid；未命中再按规范化 phone 唯一命中
 * 幂等：只写 personExtId: null / wecomUserid: null 的行，重复执行第二遍为 0 更新。
 * mono 接口未上线（404/405）或对接未配置时安全跳过并记日志，不报错轰炸。
 * P1 接收 mono 增量推送时可复用 reconcileItems(items)。
 */
@Injectable()
export class PersonMasterSyncService {
  private readonly logger = new Logger(PersonMasterSyncService.name);
  /** 单飞守卫（手动触发与定时任务可能撞车） */
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: ItemcodeClientService,
  ) {}

  private precheck(): string | null {
    if (!this.client.isEnabled()) return '未启用（ITEMCODE_ENABLED）';
    const gaps = this.client.configGaps();
    if (gaps.length > 0) return `缺少配置：${gaps.join(', ')}`;
    return null;
  }

  /** 从 mono 拉取 person_map 增量并幂等对账（定时/管理端手动触发入口） */
  async reconcileFromApi(): Promise<PersonMasterSyncOutcome> {
    const skip = this.precheck();
    if (skip) {
      this.logger.debug(`人员主档对账跳过：${skip}`);
      return { ...emptyOutcome(), skippedReason: skip };
    }
    if (this.running) {
      return { ...emptyOutcome(), skippedReason: '人员主档对账已在进行' };
    }
    this.running = true;
    try {
      const items: PersonMapItem[] = [];
      let cursor: string | undefined;
      let pages = 0;
      try {
        for (let page = 0; page < MAX_PERSON_MAP_PAGES; page++) {
          const res = await this.client.personMapPage({
            ...(cursor ? { cursor } : {}),
            limit: PERSON_MAP_PAGE_SIZE,
          });
          pages++;
          items.push(...res.items);
          if (!res.hasMore || !res.nextCursor || res.items.length === 0) break;
          cursor = res.nextCursor;
        }
      } catch (e) {
        if (e instanceof ItemcodeApiError && (e.status === 404 || e.status === 405)) {
          this.logger.warn('mono person_map 接口尚未上线（404/405），本轮跳过');
          return { ...emptyOutcome(), skippedReason: 'mono person_map 接口未上线' };
        }
        throw e;
      }
      const outcome = await this.reconcileItems(items);
      outcome.pages = pages;
      await this.recordReconcileState(outcome);
      this.logger.log(
        `人员主档对账完成：页=${pages} 扫描=${outcome.scanned} 补空=${outcome.filled} 保留=${outcome.kept} 人工清单=${outcome.manual.length}`,
      );
      return outcome;
    } finally {
      this.running = false;
    }
  }

  /** 持久化最近一次对账成功时间与指标（SystemSetting 内部键；供就绪度/Setup 派生） */
  private async recordReconcileState(outcome: PersonMasterSyncOutcome): Promise<void> {
    const value = JSON.stringify({
      at: new Date().toISOString(),
      ok: true,
      pages: outcome.pages,
      scanned: outcome.scanned,
      filled: outcome.filled,
      kept: outcome.kept,
      ambiguous: outcome.ambiguous,
      noMatch: outcome.noMatch,
      conflict: outcome.conflict,
      manualCount: outcome.manual.length,
    });
    await this.prisma.systemSetting.upsert({
      where: { key: PERSON_MASTER_RECONCILE_STATE_KEY },
      create: { key: PERSON_MASTER_RECONCILE_STATE_KEY, value, group: 'masterdata' },
      update: { value },
    });
  }

  /** 幂等写入核心（可直接喂 mono 推送的条目；只补空不覆盖，冲突进人工清单） */
  async reconcileItems(items: PersonMapItem[]): Promise<PersonMasterSyncOutcome> {
    const outcome = emptyOutcome();
    const mappings: PersonMapping[] = [];
    for (const item of items) {
      if (item.mergedIntoId != null) {
        outcome.skippedMerged++;
        continue;
      }
      mappings.push({
        personId: item.personId,
        normalizedPhone: normalizePhone(item.phone),
        wecomUserid: normalizeWecomUserid(item.wecomUserid),
        expertIds: item.expertIds,
        guideIds: item.guideIds,
        staffIds: item.staffIds,
        baseUserIds: item.baseUserIds,
      });
    }
    if (mappings.length === 0) return outcome;

    const index = buildPersonIndex(mappings);
    const mappingByPerson = new Map<number, PersonMapping>();
    for (const m of mappings) {
      if (!mappingByPerson.has(m.personId)) mappingByPerson.set(m.personId, m);
    }

    const recordPlan = (
      table: string,
      id: string,
      key: string,
      plan: MatchPlan,
      monoPersonId?: number | null,
    ): void => {
      outcome.scanned++;
      if (plan.status === 'kept') {
        // 本地已有 personExtId 与 mono 映射不一致：不覆盖，进人工清单
        if (monoPersonId != null && monoPersonId !== plan.existingPersonExtId) {
          outcome.conflict++;
          outcome.manual.push({
            table,
            id,
            key,
            status: 'conflict',
            reason: `本地 person_ext_id=${plan.existingPersonExtId} 与 mono 映射不一致（保留本地，待人工确认）`,
            candidates: [plan.existingPersonExtId as number, monoPersonId],
          });
        } else {
          outcome.kept++;
        }
        return;
      }
      if (plan.status === 'filled') {
        outcome.filled++;
        return;
      }
      if (plan.status === 'ambiguous') outcome.ambiguous++;
      else outcome.noMatch++;
      const row = planRowToReport(table, id, key, plan);
      if (row) outcome.manual.push({ ...row, status: row.status });
    };

    const uniquePerson = (set: Set<number> | undefined): number | null =>
      set && set.size === 1 ? [...set][0] : null;

    // 1) channel_store_staff：external_id → expertIds；补空 personExtId + wecomUserid
    {
      const rows = await this.prisma.storeStaff.findMany({
        select: { id: true, externalId: true, personExtId: true, wecomUserid: true },
        orderBy: { externalId: 'asc' },
      });
      for (const row of rows) {
        const plan = planStoreStaffMatch(row, index);
        const key = `external_id=${row.externalId}`;
        recordPlan(
          'channel_store_staff',
          row.id,
          key,
          plan,
          uniquePerson(index.byExpertId.get(row.externalId)),
        );
        if (plan.status === 'filled') {
          const wecomUserid = mappingByPerson.get(plan.personExtId as number)?.wecomUserid;
          const r = await this.prisma.storeStaff.updateMany({
            where: { id: row.id, personExtId: null },
            data: {
              personExtId: plan.personExtId,
              ...(wecomUserid && !row.wecomUserid ? { wecomUserid } : {}),
            },
          });
          if (r.count === 0) outcome.filled--;
        } else if (plan.status === 'kept' && !row.wecomUserid) {
          // 已有 personExtId 不变，仅补空 wecomUserid（不覆盖已有值）
          const targetId =
            uniquePerson(index.byExpertId.get(row.externalId)) ?? plan.existingPersonExtId;
          const wecomUserid = targetId != null ? mappingByPerson.get(targetId)?.wecomUserid : null;
          if (wecomUserid) {
            await this.prisma.storeStaff.updateMany({
              where: { id: row.id, wecomUserid: null },
              data: { wecomUserid },
            });
          }
        }
      }
    }

    // 2) staff_accounts：staff_ext_id → staffIds
    {
      const rows = await this.prisma.staffAccount.findMany({
        select: { id: true, staffExtId: true, personExtId: true },
        orderBy: { staffExtId: 'asc' },
      });
      for (const row of rows) {
        const plan = planStaffAccountMatch(row, index);
        recordPlan(
          'staff_accounts',
          row.id,
          `staff_ext_id=${row.staffExtId}`,
          plan,
          uniquePerson(index.byStaffId.get(row.staffExtId)),
        );
        if (plan.status === 'filled') {
          const r = await this.prisma.staffAccount.updateMany({
            where: { id: row.id, personExtId: null },
            data: { personExtId: plan.personExtId },
          });
          if (r.count === 0) outcome.filled--;
        }
      }
    }

    // 3) employees：wecomUserid 唯一命中 → 规范化 phone 唯一命中
    {
      const rows = await this.prisma.employee.findMany({
        select: { id: true, wecomUserid: true, phone: true, personExtId: true },
        orderBy: { createdAt: 'asc' },
      });
      for (const row of rows) {
        const plan = planEmployeeMatch(row, index);
        const wecom = normalizeWecomUserid(row.wecomUserid);
        const phone = normalizePhone(row.phone);
        const monoPersonId =
          uniquePerson(wecom ? index.byWecomUserid.get(wecom) : undefined) ??
          uniquePerson(phone ? index.byPhone.get(phone) : undefined);
        recordPlan(
          'employees',
          row.id,
          `wecom_userid=${row.wecomUserid ?? ''}`,
          plan,
          monoPersonId,
        );
        if (plan.status === 'filled') {
          const r = await this.prisma.employee.updateMany({
            where: { id: row.id, personExtId: null },
            data: { personExtId: plan.personExtId },
          });
          if (r.count === 0) outcome.filled--;
        }
      }
    }

    return outcome;
  }
}
