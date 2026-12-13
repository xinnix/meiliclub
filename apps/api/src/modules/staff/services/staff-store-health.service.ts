import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import type { StoreHealthGrade, StoreHealthSnapshot } from '@meiliclub/shared';
import {
  PAID_LIKE_STATUSES,
  computeHealthScores,
  resolveStoreHealthConfig,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { ForbiddenBusinessException } from '../../../core/exceptions';
import { computeAttributedStoreRevenue } from '../../agent-runtime/services/insight-agg';
import { StaffMonoClientService } from './staff-mono-client.service';
import type { StaffIdentity } from '../staff.tokens';

/** 快照参与门店（全量 ACTIVE 且已从 mono 同步 externalId 的门店；未同步店无跨仓对齐键） */
const SNAPSHOT_STORE_SELECT = {
  id: true,
  name: true,
  externalId: true,
  createdAt: true,
  dealer: { select: { externalId: true } },
} as const;

/** mono 域全量指标键（响应契约字段；缺项/失败时整键记 null 或缺失） */
const MONO_METRIC_KEYS = [
  'performanceAmountFen',
  'stockCouponRedeemedCount',
  'soldCount',
  'soldAmountFen',
  'pointsBalanceTotal',
  'scanCount',
] as const;

/** groupBy 行（by 键可空）→ 非空键值 → 计数 Map（行 where 已过滤 null 键，类型层不窄化） */
function countMap<T extends object>(rows: T[], key: keyof T): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of rows) {
    const k = row[key];
    if (typeof k === 'string') {
      map.set(k, (row as { _count: { _all: number } })._count._all);
    }
  }
  return map;
}

/** 商城域单店单日指标（value | null=分母为 0 等不可算；never missing 数据源） */
interface MallStoreDayMetrics {
  attributedRevenueFen: number;
  couponClaimedCount: number;
  couponRedeemedCount: number;
  couponRedeemRate: number | null;
  newBindingCount: number;
  bindingStockTotal: number;
  taskDoneCount: number;
  taskCompletionRate: number | null;
  activeStaffCount: number;
  activeStaffRate: number | null;
  contentReceiptCount: number;
  contentReceiptRate: number | null;
  repurchaseDone: number;
  repurchaseTotal: number;
  repurchaseRate: number | null;
}

const EMPTY_MALL_METRICS: MallStoreDayMetrics = {
  attributedRevenueFen: 0,
  couponClaimedCount: 0,
  couponRedeemedCount: 0,
  couponRedeemRate: null,
  newBindingCount: 0,
  bindingStockTotal: 0,
  taskDoneCount: 0,
  taskCompletionRate: null,
  activeStaffCount: 0,
  activeStaffRate: null,
  contentReceiptCount: 0,
  contentReceiptRate: null,
  repurchaseDone: 0,
  repurchaseTotal: 0,
  repurchaseRate: null,
};

/** UTC+8 自然日起点（对齐 insight-agg dayBucketUtc8 排他窗口语义） */
function dayStartUtc8(date: string): Date {
  return new Date(`${date}T00:00:00+08:00`);
}

/** 今日（UTC+8 口径）日期串——admin 补跑日期窗上界 */
export function todayStrUtc8(now: Date): string {
  return new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
}

/** 昨日（UTC+8 口径）日期串——快照默认窗口 */
export function yesterdayStrUtc8(now: Date): string {
  return new Date(now.getTime() + 8 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);
}

/** 日期串 + N 天偏移（负数回退）；纯日历算术（Date.UTC），无时区错位。格式由调用方把关 */
export function shiftDateStr(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** dateStart..dateEnd 闭区间日期串列表（REST days 窗口；days=1 → [date]） */
function dateRangeStrs(dateEnd: string, days: number): string[] {
  const out: string[] = [];
  for (let i = days - 1; i >= 0; i--) out.push(shiftDateStr(dateEnd, -i));
  return out;
}

/** 店龄（月，浮点）：Store.createdAt 距快照日末；< 配置月数 → 新店宽基线档 */
function storeAgeMonths(createdAt: Date, dayEnd: Date): number {
  return (dayEnd.getTime() - createdAt.getTime()) / 2_629_800_000; // 30.44 天
}

/**
 * identities Json（[{type:'guide'|'expert', extId}]）→ expert extId 列表。
 * 影子记录 identities 是 StoreStaff.externalId（user_expert.id）的桥：活跃/内容指标
 * 都经它把 StaffAccount 归到门店。脏形状收敛为空，不抛错（对齐 normalizeStaffIdentities 兜底）。
 */
function expertExtIdsOf(identities: unknown): number[] {
  if (!Array.isArray(identities)) return [];
  const out: number[] = [];
  for (const item of identities) {
    const type = typeof item === 'string' ? item : (item as { type?: unknown })?.type;
    const extId = (item as { extId?: unknown })?.extId;
    if (type === 'expert' && typeof extId === 'number') out.push(extId);
  }
  return out;
}

/**
 * 门店健康度聚合（H1+H2，方案 2026-12-10 拍板版）：
 * - 每日快照 snapshotForDate：全量 ACTIVE 门店逐店「商城域指标（本地聚合）+ mono 域指标
 *   （签名拉 store_metrics，失败记 missing 不 block）」→ 五维合成/分档（口径单源在 shared）
 *   → 幂等落 store_health_snapshots（(storeExternalId,date) 精确键 upsert，禁范围宽删）
 * - REST listForStaff：/api/staff/health 数据源，范围 HQ=全部 / DEALER=辖区 / STORE·SELF=本店
 *   （resolveScope 照 staff-store-visit 先例，无门店绑定 403）。
 * 依赖图红线：不 import 任何发送通道（agent-trigger 域先例）。
 */
@Injectable()
export class StaffStoreHealthService {
  private readonly logger = new Logger(StaffStoreHealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly monoClient: StaffMonoClientService,
  ) {}

  // ─── 快照主入口（AgentTrigger STORE_HEALTH_SNAPSHOT 消费；day 缺省 = 昨日 UTC+8）───

  async snapshotForDate(day?: string): Promise<{
    date: string;
    stores: number;
    succeeded: number;
    failed: number;
    grades: Record<string, number>;
    missingTop: string[];
  }> {
    const date = day ?? yesterdayStrUtc8(new Date());
    const dayStart = dayStartUtc8(date);
    const dayEnd = new Date(dayStart.getTime() + 86_400_000);
    const prevStart = new Date(dayStart.getTime() - 86_400_000);

    const config = resolveStoreHealthConfig((k) => this.settings.get(k));
    const stores = await this.prisma.store.findMany({
      where: { status: 'ACTIVE', deletedAt: null, externalId: { not: null } },
      select: SNAPSHOT_STORE_SELECT,
    });

    // 商城域：当日 + 前日（prevValue 供环比；独立重算，不依赖快照历史）
    const [mallNow, mallPrev] = await Promise.all([
      this.computeMallDayMetrics(dayStart, dayEnd),
      this.computeMallDayMetrics(prevStart, dayStart),
    ]);

    // mono 域：当日 + 前日，各自失败 → null（该批门店 mono 指标全记 missing/无 prevValue）
    const dealerIds = stores.map((s) => String(s.externalId));
    const [monoNow, monoPrev] = await Promise.all([
      this.monoClient.queryStoreMetrics({
        dateStart: date,
        dateEnd: date,
        dealerExternalIds: dealerIds,
      }),
      this.monoClient.queryStoreMetrics({
        dateStart: shiftDateStr(date, -1),
        dateEnd: shiftDateStr(date, -1),
        dealerExternalIds: dealerIds,
      }),
    ]);
    const monoByDealer = this.indexMonoMetrics(monoNow);
    const monoPrevByDealer = this.indexMonoMetrics(monoPrev);
    const monoMetaMissing = monoNow?.meta?.missingMetrics?.filter((k): k is string => !!k) ?? [];

    let succeeded = 0;
    const failedStores: string[] = [];
    const grades: Record<string, number> = {};
    const missingFreq = new Map<string, number>();

    for (const store of stores) {
      const storeExtId = store.externalId!;
      try {
        const nowMetrics = mallNow.get(store.id) ?? EMPTY_MALL_METRICS;
        const prevMetrics = mallPrev.get(store.id) ?? EMPTY_MALL_METRICS;
        const dealerExtKey = String(storeExtId);
        const monoItem = monoByDealer.get(dealerExtKey);
        const monoPrevItem = monoPrevByDealer.get(dealerExtKey);
        // mono 整批失败或该店条目缺失 → 单条目 null（数据源不可用）；条目在但字段缺 → {value:null}
        const monoAvailable = monoNow !== null && monoItem != null;

        const { values, metrics } = this.buildMetricRecord({
          nowMetrics,
          prevMetrics,
          monoItem,
          monoPrevItem,
          monoAvailable,
        });

        const scores = computeHealthScores({
          values,
          config,
          storeAgeMonths: storeAgeMonths(store.createdAt, dayEnd),
          monoMissing: monoMetaMissing,
        });
        for (const k of scores.missingMetrics) missingFreq.set(k, (missingFreq.get(k) ?? 0) + 1);
        grades[scores.grade] = (grades[scores.grade] ?? 0) + 1;

        await this.prisma.storeHealthSnapshot.upsert({
          where: { storeExternalId_date: { storeExternalId: storeExtId, date } },
          create: {
            storeExternalId: storeExtId,
            dealerExternalId: store.dealer?.externalId ?? null,
            storeName: store.name,
            date,
            fiveScores: scores.fiveScores as unknown as Prisma.InputJsonValue,
            totalScore: scores.totalScore,
            grade: scores.grade,
            metrics: metrics as unknown as Prisma.InputJsonValue,
            missingMetrics: scores.missingMetrics as unknown as Prisma.InputJsonValue,
            computedAt: new Date(),
          },
          update: {
            dealerExternalId: store.dealer?.externalId ?? null,
            storeName: store.name,
            fiveScores: scores.fiveScores as unknown as Prisma.InputJsonValue,
            totalScore: scores.totalScore,
            grade: scores.grade,
            metrics: metrics as unknown as Prisma.InputJsonValue,
            missingMetrics: scores.missingMetrics as unknown as Prisma.InputJsonValue,
            computedAt: new Date(),
          },
        });
        succeeded += 1;
      } catch (e) {
        failedStores.push(`${store.name}(${storeExtId})`);
        this.logger.warn(
          `门店健康快照单店失败 ${store.name}(${storeExtId}) @ ${date}: ${e instanceof Error ? e.message : e}`,
        );
      }
    }

    const missingTop = [...missingFreq.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k]) => k);
    const summary = {
      date,
      stores: stores.length,
      succeeded,
      failed: failedStores.length,
      grades,
      missingTop,
    };
    if (failedStores.length > 0) {
      // 失败店不回滚已成功行（次日幂等覆盖）；抛错让 AgentRun 落 FAILED 走既有重试语义
      throw new Error(
        `门店健康快照部分失败（${failedStores.length}/${stores.length}）：${failedStores.join('、')}`,
      );
    }
    return summary;
  }

  // ─── REST /api/staff/health 数据源 ──────────────────────────────────────

  /**
   * 范围过滤（resolveScope 照 staff-store-visit 先例）：HQ=ANY / DEALER=dealerExternalId 辖区 /
   * STORE·SELF=StoreStaff.externalId=staffExtId → 门店。未关联/停用门店档案 → 403（范围校验先于返回）。
   * 例外：SELF+guide（美导挂经销商的区域岗位，无门店档案）→ 辖区视角（同 DEALER 过滤，响应 scope 标 DEALER）。
   */
  async listForStaff(
    staff: StaffIdentity,
    opts: { date?: string; days?: number },
  ): Promise<{ scope: StaffIdentity['scope']; dataDate: string; items: StoreHealthSnapshot[] }> {
    const now = new Date();
    const dataDate = opts.date ?? yesterdayStrUtc8(now);
    const days = Math.min(Math.max(opts.days ?? 1, 1), 90);
    const dates = dateRangeStrs(dataDate, days);

    const scopeWhere: Prisma.StoreHealthSnapshotWhereInput = {};
    // 美导（guide）票面 scope=SELF 但无门店档案：健康域按区域岗位视角走经销商辖区过滤
    // （方案 A，item 68），与 DEALER 分支同款（直属一层门店，不做 dealerPath 递归）。
    // 响应 scope 标 DEALER 是健康域视角、仅供前端形态分流；美导会话身份仍是 SELF，
    // 不影响 staff-jwt.guard 及其他 scope 消费点（staff-today/store-visit 等）。
    const guideRegionView = staff.scope === 'SELF' && staff.identities.includes('guide');
    if (staff.scope === 'DEALER' || guideRegionView) {
      scopeWhere.dealerExternalId = staff.dealerId;
    } else if (staff.scope === 'STORE' || staff.scope === 'SELF') {
      const storeStaff = await this.lookupStoreStaff(staff.staffExtId);
      if (!storeStaff) {
        throw new ForbiddenBusinessException(
          '当前账号未关联门店档案，无法查看门店健康度',
          'STAFF_HEALTH_NO_STORE_BINDING',
        );
      }
      const storeExternalId =
        (await this.resolveStoreExternalId(storeStaff.storeId)) ?? storeStaff.storeExternalId;
      if (storeExternalId == null) {
        throw new ForbiddenBusinessException(
          '所在门店尚未同步一物一码档案，暂无健康度快照',
          'STAFF_HEALTH_STORE_NOT_SYNCED',
        );
      }
      scopeWhere.storeExternalId = storeExternalId;
    }

    const rows = await this.prisma.storeHealthSnapshot.findMany({
      where: { date: { in: dates }, ...scopeWhere },
      orderBy: [{ date: 'desc' }, { storeName: 'asc' }],
    });

    return {
      scope: guideRegionView ? 'DEALER' : staff.scope,
      dataDate,
      items: rows.map((r) => this.toSnapshotView(r)),
    };
  }

  // ─── admin /insight「门店健康」tab 数据源（H3；总部全量，无范围过滤）────────

  /**
   * 单日全量列表 + 汇总。date 缺省昨日（UTC+8，T+1 口径）。
   * 排序 totalScore desc、null 尾（Postgres orderBy desc 会把 NULL 排最前，JS 排序兜住），
   * 同分按门店名升序；avgScore = 有评分门店均值（保留 1 位小数，全缺 → null）。
   */
  async listForAdminDate(date?: string): Promise<{
    dataDate: string;
    summary: {
      storeCount: number;
      green: number;
      yellow: number;
      red: number;
      unknown: number;
      avgScore: number | null;
    };
    items: StoreHealthSnapshot[];
  }> {
    const dataDate = date ?? yesterdayStrUtc8(new Date());
    const rows = await this.prisma.storeHealthSnapshot.findMany({ where: { date: dataDate } });
    const items = rows.map((r) => this.toSnapshotView(r));
    items.sort((a, b) => {
      if (a.totalScore == null && b.totalScore == null)
        return a.storeName.localeCompare(b.storeName);
      if (a.totalScore == null) return 1;
      if (b.totalScore == null) return -1;
      return b.totalScore - a.totalScore || a.storeName.localeCompare(b.storeName);
    });
    const grades: Record<StoreHealthGrade, number> = { GREEN: 0, YELLOW: 0, RED: 0, UNKNOWN: 0 };
    let scoreSum = 0;
    let scoreCount = 0;
    for (const item of items) {
      grades[item.grade in grades ? item.grade : 'UNKNOWN'] += 1;
      if (item.totalScore != null) {
        scoreSum += item.totalScore;
        scoreCount += 1;
      }
    }
    return {
      dataDate,
      summary: {
        storeCount: items.length,
        green: grades.GREEN,
        yellow: grades.YELLOW,
        red: grades.RED,
        unknown: grades.UNKNOWN,
        avgScore: scoreCount > 0 ? Math.round((scoreSum / scoreCount) * 10) / 10 : null,
      },
      items,
    };
  }

  /**
   * 单店近 N 日序列（admin 行展开 30 日趋势）。窗口止于昨日（最新数据日），
   * date 升序、缺日不补；days 双重收窄 [1,90]（tRPC 入参已校验，防御直调）。
   */
  async listTrendForAdminStore(
    storeExternalId: number,
    days: number,
  ): Promise<StoreHealthSnapshot[]> {
    const n = Math.min(Math.max(days, 1), 90);
    const dates = dateRangeStrs(yesterdayStrUtc8(new Date()), n);
    const rows = await this.prisma.storeHealthSnapshot.findMany({
      where: { storeExternalId, date: { in: dates } },
      orderBy: { date: 'asc' },
    });
    return rows.map((r) => this.toSnapshotView(r));
  }

  // ─── 商城域批量聚合（当日 + 前日各跑一遍；全部复用既有口径，不复制逻辑）──────

  /**
   * 单窗口、全门店一次取数（防 N+1）：归因营收（insight-agg 拍板口径）/ 券漏斗 /
   * 任务（CopilotTask.storeId，PENDING+DONE 二值口径对齐 StaffTasksService.stats）/
   * 活跃（StaffAccount.lastSeenAt 当日 + 在册 StoreStaff 分母，identities expert extId 桥接）/
   * 内容回执 / 绑定（当日新增 ACTIVE + 存量）/ 复购（30 天窗 contactId∪userId，按门店单）。
   */
  private async computeMallDayMetrics(
    windowStart: Date,
    windowEnd: Date,
  ): Promise<Map<string, MallStoreDayMetrics>> {
    const repurchaseStart = new Date(windowEnd.getTime() - 30 * 86_400_000);

    const [
      attributed,
      couponClaimed,
      couponRedeemed,
      couponOpening,
      taskDone,
      taskPending,
      storeStaffRows,
      activeAccounts,
      newBindings,
      stockBindings,
      receiptRows,
      repurchaseGroups,
    ] = await Promise.all([
      computeAttributedStoreRevenue(this.prisma, windowStart, windowEnd),
      this.prisma.coupon.groupBy({
        by: ['claimedStoreId'],
        _count: { _all: true },
        where: { claimedStoreId: { not: null }, createdAt: { gte: windowStart, lt: windowEnd } },
      }),
      this.prisma.coupon.groupBy({
        by: ['claimedStoreId'],
        _count: { _all: true },
        where: {
          claimedStoreId: { not: null },
          status: 'REDEEMED',
          redeemedAt: { gte: windowStart, lt: windowEnd },
        },
      }),
      // 期初待核销：窗口前已领取且仍未核销（核销率分母 = 当日核销 + 期初待核销）
      this.prisma.coupon.groupBy({
        by: ['claimedStoreId'],
        _count: { _all: true },
        where: { claimedStoreId: { not: null }, status: 'ISSUED', createdAt: { lt: windowStart } },
      }),
      this.prisma.copilotTask.groupBy({
        by: ['storeId'],
        _count: { _all: true },
        where: {
          storeId: { not: null },
          status: 'DONE',
          doneAt: { gte: windowStart, lt: windowEnd },
        },
      }),
      // 到期未完成：PENDING 且 triggerAt ≤ 窗口末（含逾期积压——健康信号该罚）
      this.prisma.copilotTask.groupBy({
        by: ['storeId'],
        _count: { _all: true },
        where: { storeId: { not: null }, status: 'PENDING', triggerAt: { lt: windowEnd } },
      }),
      this.prisma.storeStaff.findMany({
        where: { isActive: true, storeId: { not: null } },
        select: { storeId: true, externalId: true },
      }),
      this.prisma.staffAccount.findMany({
        where: { isActive: true, lastSeenAt: { gte: windowStart, lt: windowEnd } },
        select: { identities: true },
      }),
      this.prisma.channelBinding.groupBy({
        by: ['storeId'],
        _count: { _all: true },
        where: {
          storeId: { not: null },
          status: 'ACTIVE',
          createdAt: { gte: windowStart, lt: windowEnd },
        },
      }),
      this.prisma.channelBinding.groupBy({
        by: ['storeId'],
        _count: { _all: true },
        where: { storeId: { not: null }, status: 'ACTIVE' },
      }),
      this.prisma.staffContentReceipt.findMany({
        where: { createdAt: { gte: windowStart, lt: windowEnd } },
        select: { staffAccountId: true, status: true },
      }),
      // 复购（30 天窗）：storeId×contactId / storeId×userId 双 groupBy，JS 并集同 computeRepurchase 口径
      Promise.all([
        this.prisma.order.groupBy({
          by: ['storeId', 'contactId'],
          _count: { _all: true },
          where: {
            storeId: { not: null },
            contactId: { not: null },
            status: { in: [...PAID_LIKE_STATUSES] },
            createdAt: { gte: repurchaseStart, lt: windowEnd },
          },
        }),
        this.prisma.order.groupBy({
          by: ['storeId', 'userId'],
          _count: { _all: true },
          where: {
            storeId: { not: null },
            userId: { not: null },
            status: { in: [...PAID_LIKE_STATUSES] },
            createdAt: { gte: repurchaseStart, lt: windowEnd },
          },
        }),
      ]),
    ]);

    // 活跃员工：expert extId → 已活跃集合；分母按门店在册 StoreStaff
    const activeExtIds = new Set<number>();
    for (const account of activeAccounts) {
      for (const extId of expertExtIdsOf(account.identities)) activeExtIds.add(extId);
    }
    const staffByStore = new Map<string, { total: number; active: number }>();
    for (const row of storeStaffRows) {
      const bucket = staffByStore.get(row.storeId!) ?? { total: 0, active: 0 };
      bucket.total += 1;
      if (activeExtIds.has(row.externalId)) bucket.active += 1;
      staffByStore.set(row.storeId!, bucket);
    }

    // 内容回执：staffAccountId → 门店（经 identities expert extId ↔ StoreStaff.externalId）
    const receiptAccounts = receiptRows.length
      ? await this.prisma.staffAccount.findMany({
          where: { id: { in: [...new Set(receiptRows.map((r) => r.staffAccountId))] } },
          select: { id: true, identities: true },
        })
      : [];
    const accountStoreIds = new Map<string, Set<string>>();
    const extToStores = new Map<number, Set<string>>();
    for (const row of storeStaffRows) {
      const set = extToStores.get(row.externalId) ?? new Set<string>();
      set.add(row.storeId!);
      extToStores.set(row.externalId, set);
    }
    for (const account of receiptAccounts) {
      const stores = new Set<string>();
      for (const extId of expertExtIdsOf(account.identities)) {
        for (const storeId of extToStores.get(extId) ?? []) stores.add(storeId);
      }
      accountStoreIds.set(account.id, stores);
    }
    const receiptByStore = new Map<string, { allocated: number; published: number }>();
    for (const receipt of receiptRows) {
      for (const storeId of accountStoreIds.get(receipt.staffAccountId) ?? []) {
        const bucket = receiptByStore.get(storeId) ?? { allocated: 0, published: 0 };
        bucket.allocated += 1;
        if (receipt.status === 'PUBLISHED') bucket.published += 1;
        receiptByStore.set(storeId, bucket);
      }
    }

    const claimedMap = countMap(couponClaimed, 'claimedStoreId');
    const redeemedMap = countMap(couponRedeemed, 'claimedStoreId');
    const openingMap = countMap(couponOpening, 'claimedStoreId');
    const taskDoneMap = countMap(taskDone, 'storeId');
    const taskPendingMap = countMap(taskPending, 'storeId');
    const newBindingMap = countMap(newBindings, 'storeId');
    const stockBindingMap = countMap(stockBindings, 'storeId');

    // 复购并集：任一主体（联系人/会员）≥2 单 → done；分母 = 主体并集
    const repurchaseByStore = new Map<string, { done: Set<string>; total: Set<string> }>();
    const addRepurchaseGroup = (
      storeId: string | null,
      subjectKey: string,
      count: number,
    ): void => {
      if (!storeId) return;
      const bucket = repurchaseByStore.get(storeId) ?? { done: new Set(), total: new Set() };
      bucket.total.add(subjectKey);
      if (count >= 2) bucket.done.add(subjectKey);
      repurchaseByStore.set(storeId, bucket);
    };
    for (const g of repurchaseGroups[0])
      addRepurchaseGroup(g.storeId, `c:${g.contactId}`, g._count._all);
    for (const g of repurchaseGroups[1])
      addRepurchaseGroup(g.storeId, `u:${g.userId}`, g._count._all);
    const out = new Map<string, MallStoreDayMetrics>();
    const mergeStore = (storeId: string): void => {
      if (out.has(storeId)) return;
      const staffBucket = staffByStore.get(storeId);
      const receiptBucket = receiptByStore.get(storeId);
      const repurchase = repurchaseByStore.get(storeId);
      const redeemed = redeemedMap.get(storeId) ?? 0;
      const opening = openingMap.get(storeId) ?? 0;
      const taskDoneCount = taskDoneMap.get(storeId) ?? 0;
      const taskDue = taskDoneCount + (taskPendingMap.get(storeId) ?? 0);
      const repurchaseTotal = repurchase ? repurchase.total.size : 0;
      const repurchaseDone = repurchase ? repurchase.done.size : 0;
      out.set(storeId, {
        ...EMPTY_MALL_METRICS,
        attributedRevenueFen: attributed.byStore.get(storeId)?.revenueFen ?? 0,
        couponClaimedCount: claimedMap.get(storeId) ?? 0,
        couponRedeemedCount: redeemed,
        couponRedeemRate: redeemed + opening > 0 ? redeemed / (redeemed + opening) : null,
        newBindingCount: newBindingMap.get(storeId) ?? 0,
        bindingStockTotal: stockBindingMap.get(storeId) ?? 0,
        taskDoneCount,
        taskCompletionRate: taskDue > 0 ? taskDoneCount / taskDue : null,
        activeStaffCount: staffBucket?.active ?? 0,
        activeStaffRate:
          staffBucket && staffBucket.total > 0 ? staffBucket.active / staffBucket.total : null,
        contentReceiptCount: receiptBucket?.allocated ?? 0,
        contentReceiptRate:
          receiptBucket && receiptBucket.allocated > 0
            ? receiptBucket.published / receiptBucket.allocated
            : null,
        repurchaseDone,
        repurchaseTotal,
        repurchaseRate: repurchaseTotal > 0 ? repurchaseDone / repurchaseTotal : null,
      });
    };
    for (const storeId of attributed.byStore.keys()) mergeStore(storeId);
    for (const storeId of staffByStore.keys()) mergeStore(storeId);
    for (const storeId of stockBindingMap.keys()) mergeStore(storeId);
    return out;
  }

  // ─── mono 域与 metrics 记录组装 ────────────────────────────────────────

  /** mono 响应 → dealerExternalId(字符串) → {metrics, meta}（item null/缺 → 该店不可用） */
  private indexMonoMetrics(
    response: Awaited<ReturnType<StaffMonoClientService['queryStoreMetrics']>>,
  ): Map<string, NonNullable<StoreMetricsItemShape>> {
    const map = new Map<string, NonNullable<StoreMetricsItemShape>>();
    for (const item of response?.items ?? []) {
      if (item) map.set(item.dealerExternalId, item);
    }
    return map;
  }

  /** 全量指标记录（打分集 + 只记录集）：value=当日、prevValue=前日；mono 不可用 → 整键 null */
  private buildMetricRecord(args: {
    nowMetrics: MallStoreDayMetrics;
    prevMetrics: MallStoreDayMetrics;
    monoItem: StoreMetricsItemShape | undefined;
    monoPrevItem: StoreMetricsItemShape | undefined;
    monoAvailable: boolean;
  }): {
    values: Record<string, number | null>;
    metrics: Record<string, { value: number | null; prevValue: number | null } | null>;
  } {
    const { nowMetrics, prevMetrics, monoItem, monoPrevItem, monoAvailable } = args;
    const mallValues: Record<string, number | null> = {
      attributedRevenueFen: nowMetrics.attributedRevenueFen,
      couponClaimedCount: nowMetrics.couponClaimedCount,
      couponRedeemedCount: nowMetrics.couponRedeemedCount,
      couponRedeemRate: nowMetrics.couponRedeemRate,
      newBindingCount: nowMetrics.newBindingCount,
      bindingStockTotal: nowMetrics.bindingStockTotal,
      taskDoneCount: nowMetrics.taskDoneCount,
      taskCompletionRate: nowMetrics.taskCompletionRate,
      activeStaffCount: nowMetrics.activeStaffCount,
      activeStaffRate: nowMetrics.activeStaffRate,
      contentReceiptCount: nowMetrics.contentReceiptCount,
      contentReceiptRate: nowMetrics.contentReceiptRate,
      repurchaseDone: nowMetrics.repurchaseDone,
      repurchaseTotal: nowMetrics.repurchaseTotal,
      repurchaseRate: nowMetrics.repurchaseRate,
    };
    const mallPrev: Record<string, number | null> = {
      attributedRevenueFen: prevMetrics.attributedRevenueFen,
      couponClaimedCount: prevMetrics.couponClaimedCount,
      couponRedeemedCount: prevMetrics.couponRedeemedCount,
      couponRedeemRate: prevMetrics.couponRedeemRate,
      newBindingCount: prevMetrics.newBindingCount,
      bindingStockTotal: prevMetrics.bindingStockTotal,
      taskDoneCount: prevMetrics.taskDoneCount,
      taskCompletionRate: prevMetrics.taskCompletionRate,
      activeStaffCount: prevMetrics.activeStaffCount,
      activeStaffRate: prevMetrics.activeStaffRate,
      contentReceiptCount: prevMetrics.contentReceiptCount,
      contentReceiptRate: prevMetrics.contentReceiptRate,
      repurchaseDone: prevMetrics.repurchaseDone,
      repurchaseTotal: prevMetrics.repurchaseTotal,
      repurchaseRate: prevMetrics.repurchaseRate,
    };

    const metrics: Record<string, { value: number | null; prevValue: number | null } | null> = {};
    const values: Record<string, number | null> = {};

    for (const [key, value] of Object.entries(mallValues)) {
      metrics[key] = { value, prevValue: mallPrev[key] ?? null };
      values[key] = value;
    }
    for (const key of MONO_METRIC_KEYS) {
      if (!monoAvailable) {
        metrics[key] = null; // mono 整批失败/该店条目缺：数据源不可用
        values[key] = null;
        continue;
      }
      const nowVal = monoItem?.metrics?.[key];
      const prevVal = monoPrevItem?.metrics?.[key];
      metrics[key] = {
        value: typeof nowVal === 'number' ? nowVal : null,
        prevValue: typeof prevVal === 'number' ? prevVal : null,
      };
      values[key] = typeof nowVal === 'number' ? nowVal : null;
    }
    return { values, metrics };
  }

  // ─── 范围解析与行视图 ────────────────────────────────────────────────

  private lookupStoreStaff(staffExtId: number) {
    return this.prisma.storeStaff.findUnique({
      where: { externalId: staffExtId },
      select: { id: true, storeId: true, storeExternalId: true, isActive: true },
    });
  }

  /** storeId → Store.externalId（未同步/已删门店 → null，回落 StoreStaff.storeExternalId） */
  private async resolveStoreExternalId(storeId: string | null): Promise<number | null> {
    if (!storeId) return null;
    const store = await this.prisma.store.findUnique({
      where: { id: storeId },
      select: { externalId: true, deletedAt: true },
    });
    return store && !store.deletedAt ? store.externalId : null;
  }

  private toSnapshotView(row: {
    storeExternalId: number;
    dealerExternalId: number | null;
    storeName: string;
    date: string;
    fiveScores: Prisma.JsonValue;
    totalScore: number | null;
    grade: string;
    metrics: Prisma.JsonValue;
    missingMetrics: Prisma.JsonValue;
    computedAt: Date;
  }): StoreHealthSnapshot {
    return {
      dealerExternalId: row.dealerExternalId != null ? String(row.dealerExternalId) : null,
      storeExternalId: String(row.storeExternalId),
      storeName: row.storeName,
      date: row.date,
      fiveScores: (row.fiveScores ?? {}) as StoreHealthSnapshot['fiveScores'],
      totalScore: row.totalScore,
      grade: row.grade as StoreHealthGrade,
      metrics: (row.metrics ?? {}) as StoreHealthSnapshot['metrics'],
      missingMetrics: (row.missingMetrics ?? []) as string[],
      computedAt: row.computedAt.toISOString(),
    };
  }
}

/** mono store_metrics 单店条目（queryStoreMetrics 响应元素形状，本地引用防循环 import） */
type StoreMetricsItemShape = {
  dealerExternalId: string;
  metrics?: Partial<Record<(typeof MONO_METRIC_KEYS)[number], number | null | undefined>>;
};
