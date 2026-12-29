import type {
  ProfitSharingBatchBeneficiary,
  ProfitSharingShareSettleState,
} from '@meiliclub/shared';

/** 批次受益方（仅三方，不含 BRAND） */
export const BATCH_BENEFICIARY_TYPES: ProfitSharingBatchBeneficiary[] = [
  'DEALER',
  'STORE',
  'BEAUTICIAN',
];

export interface LedgerShareSource {
  orderId: string;
  orderNo?: string;
  status: string;
  recordId?: string;
  payeeType?: string;
  calcBaseFen?: number;
  dealerAmountFen?: number | null;
  storeAmountFen?: number | null;
  beauticianAmountFen?: number | null;
  dealerExternalId?: number | null;
  storeExternalId?: number | null;
  beauticianExternalId?: number | null;
  storeId?: string | null;
  recordedAt?: Date | string;
}

export interface BatchLike {
  id: string;
  batchNo: string;
  status: string;
  settlementMethod?: string | null;
}

export interface BatchItemLike {
  ledgerId: string;
  beneficiaryType: string;
  removedAt?: Date | string | null;
  batchId?: string;
  batch?: BatchLike | null;
}

export interface LedgerShareStates {
  dealerSettleState: ProfitSharingShareSettleState;
  storeSettleState: ProfitSharingShareSettleState;
  beauticianSettleState: ProfitSharingShareSettleState;
  dealerBatchNo: string | null;
  storeBatchNo: string | null;
  beauticianBatchNo: string | null;
}

/** 该受益方在流水上的份额金额（分） */
export function shareAmountOf(ledger: LedgerShareSource, type: string): number {
  const raw =
    type === 'DEALER'
      ? ledger.dealerAmountFen
      : type === 'STORE'
        ? ledger.storeAmountFen
        : type === 'BEAUTICIAN'
          ? ledger.beauticianAmountFen
          : 0;
  const n = Number(raw ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 受益方标识口径（与 SettlementStatement.beneficiaryKey 一致）：
 *   DEALER = String(dealerExternalId)
 *   STORE = storeId ?? String(storeExternalId)
 *   BEAUTICIAN = String(beauticianExternalId)
 */
export function shareKeyOf(ledger: LedgerShareSource, type: string): string | null {
  if (type === 'DEALER') {
    return ledger.dealerExternalId != null ? String(ledger.dealerExternalId) : null;
  }
  if (type === 'BEAUTICIAN') {
    return ledger.beauticianExternalId != null ? String(ledger.beauticianExternalId) : null;
  }
  if (type === 'STORE') {
    if (ledger.storeId) return ledger.storeId;
    return ledger.storeExternalId != null ? String(ledger.storeExternalId) : null;
  }
  return null;
}

/** 流水上所有正数受益方份额（DEALER/STORE/BEAUTICIAN） */
export function extractPositiveShares(
  ledger: LedgerShareSource,
): Array<{ type: ProfitSharingBatchBeneficiary; amountFen: number; key: string | null }> {
  const out: Array<{ type: ProfitSharingBatchBeneficiary; amountFen: number; key: string | null }> =
    [];
  for (const type of BATCH_BENEFICIARY_TYPES) {
    const amountFen = shareAmountOf(ledger, type);
    if (amountFen > 0) out.push({ type, amountFen, key: shareKeyOf(ledger, type) });
  }
  return out;
}

type OrderStatusLookup = Map<string, string> | Record<string, string | undefined> | undefined;

function getOrderStatus(
  lookup: OrderStatusLookup,
  orderId: string | undefined,
): string | undefined {
  if (!lookup || !orderId) return undefined;
  if (lookup instanceof Map) return lookup.get(orderId);
  return lookup[orderId];
}

function resolveShareState(
  ledger: LedgerShareSource,
  type: ProfitSharingBatchBeneficiary,
  activeItems: BatchItemLike[],
  orderStatusLookup: OrderStatusLookup,
): { state: ProfitSharingShareSettleState; batchNo: string | null } {
  const amount = shareAmountOf(ledger, type);
  if (amount <= 0) return { state: 'PENDING', batchNo: null };

  const matching = activeItems
    .filter((item) => item.beneficiaryType === type && item.batch)
    .map((item) => item.batch!)
    // 已结优先，其次在批（同份额正常至多一条，取消/移除由 activeItems 过滤保证）
    .sort((a, b) => {
      const rank = (s: string) => (s === 'SETTLED' ? 2 : 1);
      return rank(b.status) - rank(a.status);
    });

  if (matching.length > 0) {
    for (const batch of matching) {
      const batchNo = batch.batchNo ?? null;
      if (batch.status === 'SETTLED') return { state: 'SETTLED', batchNo };
      if (batch.status === 'EXECUTING' || batch.status === 'PARTIAL_FAILED') {
        const orderStatus = getOrderStatus(orderStatusLookup, ledger.orderId);
        if (
          batch.settlementMethod === 'WX_PROFIT_SHARING' &&
          (orderStatus === 'FINISHED' || orderStatus === 'UNFROZEN')
        ) {
          return { state: 'SETTLED', batchNo };
        }
        return { state: 'IN_BATCH', batchNo };
      }
      // DRAFT / INVOICED
      return { state: 'IN_BATCH', batchNo };
    }
  }

  // 旧数据兼容：存量 SETTLED_OFFLINE 流水若完全没有任何回填批次明细，则各正数份额视为已结；
  // 若已有部分回填明细（例如旧对账单只结经销商份额），未出现在明细里的受益方份额仍为待结。
  if (ledger.status === 'SETTLED_OFFLINE' && activeItems.length === 0) {
    return { state: 'SETTLED', batchNo: null };
  }
  return { state: 'PENDING', batchNo: null };
}

/**
 * 由批次明细 + 批次状态 + 执行记录派生一条流水三个受益方的结算状态与批次号。
 * - VOID：ledger.status === 'VOID' 时三方均为 VOID，batchNo 为 null；
 * - 正数份额按未移除 item 所属非 CANCELLED 批次派生：
 *     SETTLED → 已结；EXECUTING/PARTIAL_FAILED 且 WX 执行记录 FINISHED/UNFROZEN → 已结；否则 IN_BATCH；
 *     DRAFT/INVOICED → IN_BATCH；
 * - 零金额份额恒为 PENDING（无份额语义，不参与「全份额结清」判定）。
 */
export function deriveLedgerShareStates(
  ledger: LedgerShareSource,
  items: BatchItemLike[],
  orderStatusLookup?: OrderStatusLookup,
): LedgerShareStates {
  const activeItems = (items ?? []).filter(
    (item) => !item.removedAt && item.batch && item.batch.status !== 'CANCELLED',
  );
  if (ledger.status === 'VOID') {
    return {
      dealerSettleState: 'VOID',
      storeSettleState: 'VOID',
      beauticianSettleState: 'VOID',
      dealerBatchNo: null,
      storeBatchNo: null,
      beauticianBatchNo: null,
    };
  }
  const dealer = resolveShareState(ledger, 'DEALER', activeItems, orderStatusLookup);
  const store = resolveShareState(ledger, 'STORE', activeItems, orderStatusLookup);
  const beautician = resolveShareState(ledger, 'BEAUTICIAN', activeItems, orderStatusLookup);
  return {
    dealerSettleState: dealer.state,
    storeSettleState: store.state,
    beauticianSettleState: beautician.state,
    dealerBatchNo: dealer.batchNo,
    storeBatchNo: store.batchNo,
    beauticianBatchNo: beautician.batchNo,
  };
}

/** 该流水所有正数受益方份额是否均已结清（VOID / 无正数份额返回 false） */
export function isLedgerFullySettled(
  ledger: LedgerShareSource,
  states: LedgerShareStates,
): boolean {
  if (ledger.status === 'VOID') return false;
  const positive = extractPositiveShares(ledger);
  if (positive.length === 0) return false;
  const stateOf = (type: ProfitSharingBatchBeneficiary): ProfitSharingShareSettleState =>
    type === 'DEALER'
      ? states.dealerSettleState
      : type === 'STORE'
        ? states.storeSettleState
        : states.beauticianSettleState;
  return positive.every((share) => stateOf(share.type) === 'SETTLED');
}

/** 北京时间 YYYYMMDD（批次号日期段） */
export function formatBatchDate(now: Date): string {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, '');
}

/** Prisma Json 字段 → string[]（脏数据收敛为空数组） */
export function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

/** Date | string | null → ISO string | null */
export function toIsoString(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toISOString();
}

/**
 * 读取流水未移除的批次明细并挂上所属批次（避免 Prisma 关系查询，便于单测内存 mock 与跨表批处理）。
 * 表不存在（旧测试 mock）时安全返回空 Map。
 */
export async function loadItemsWithBatchesForLedgers(
  prisma: any,
  ledgerIds: string[],
  options: { beneficiaryType?: string } = {},
): Promise<Map<string, BatchItemLike[]>> {
  const map = new Map<string, BatchItemLike[]>();
  if (ledgerIds.length === 0) return map;
  const itemTable = prisma?.profitSharingBatchItem;
  if (!itemTable?.findMany) return map;
  const where: Record<string, any> = { ledgerId: { in: ledgerIds }, removedAt: null };
  if (options.beneficiaryType) where.beneficiaryType = options.beneficiaryType;
  const items = await itemTable.findMany({ where });
  if (!Array.isArray(items) || items.length === 0) return map;
  const batchIds = [...new Set(items.map((item: any) => item.batchId))];
  let batches: BatchLike[] = [];
  const batchTable = prisma?.profitSharingBatch;
  if (batchTable?.findMany) {
    batches = await batchTable.findMany({ where: { id: { in: batchIds } } });
  }
  const batchMap = new Map(batches.map((b) => [b.id, b]));
  for (const item of items) {
    const batch = batchMap.get(item.batchId) ?? null;
    const arr = map.get(item.ledgerId) ?? [];
    arr.push({ ...item, batch });
    map.set(item.ledgerId, arr);
  }
  return map;
}

/** 按 ledger 关联订单读取执行记录状态（orderId → ProfitSharingOrder.status） */
export async function loadOrderStatusMapForLedgers(
  prisma: any,
  ledgers: Array<{ orderId: string }>,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const orderIds = [...new Set(ledgers.map((l) => l.orderId).filter(Boolean))];
  if (orderIds.length === 0) return map;
  const orderTable = prisma?.profitSharingOrder;
  if (!orderTable?.findMany) return map;
  const rows = await orderTable.findMany({
    where: { orderId: { in: orderIds } },
    select: { orderId: true, status: true },
  });
  for (const row of rows ?? []) {
    if (row?.orderId && row?.status) map.set(row.orderId, row.status);
  }
  return map;
}

/** 批量派生流水各受益方结算状态并原样保留流水字段（管理端流水列表/详情与员工端共用） */
export async function enrichLedgersWithShareStates<T extends LedgerShareSource>(
  prisma: any,
  ledgers: T[],
): Promise<Array<T & LedgerShareStates>> {
  if (!ledgers || ledgers.length === 0) return [];
  const itemsMap = await loadItemsWithBatchesForLedgers(
    prisma,
    ledgers.map((l) => String((l as any).id ?? '')).filter(Boolean),
  );
  const orderStatusMap = await loadOrderStatusMapForLedgers(prisma, ledgers);
  return ledgers.map((ledger) => {
    const items = itemsMap.get((ledger as any).id) ?? [];
    const states = deriveLedgerShareStates(ledger, items, orderStatusMap);
    return { ...ledger, ...states };
  });
}

/** 可解析受益方名称的流水字段（本地 ID + 一物一码外部 ID 快照） */
export interface LedgerBeneficiaryNameSource {
  dealerId?: string | null;
  dealerExternalId?: number | null;
  storeId?: string | null;
  storeExternalId?: number | null;
  beauticianExternalId?: number | null;
}

export interface LedgerBeneficiaryNames {
  dealerName: string | null;
  storeName: string | null;
  beauticianName: string | null;
}

/**
 * 批量解析流水受益方名称（管理端流水详情与导出共用；避免逐行 N+1）：
 * - 经销商：Dealer.externalId（ledger.dealerExternalId），回退 Dealer.id（ledger.dealerId）
 * - 门店：Store.externalId（ledger.storeExternalId），回退 Store.id（ledger.storeId）
 * - 美容师：StoreStaff.externalId（ledger.beauticianExternalId），未命中回落 StaffAccount（staffExtId / identities expert extId）
 * 流水是历史快照：软删/停用的主体仍返回原名；表行缺失（未同步/已物理删除）统一回落 null，不回退成数字 ID。
 */
export async function attachLedgerBeneficiaryNames<T extends LedgerBeneficiaryNameSource>(
  prisma: any,
  ledgers: T[],
): Promise<Array<T & LedgerBeneficiaryNames>> {
  if (!ledgers || ledgers.length === 0) return [];

  const dealerIds = [...new Set(ledgers.map((l) => l.dealerId).filter((v): v is string => !!v))];
  const dealerExtIds = [
    ...new Set(
      ledgers.map((l) => l.dealerExternalId).filter((v): v is number => typeof v === 'number'),
    ),
  ];
  const storeIds = [...new Set(ledgers.map((l) => l.storeId).filter((v): v is string => !!v))];
  const storeExtIds = [
    ...new Set(
      ledgers.map((l) => l.storeExternalId).filter((v): v is number => typeof v === 'number'),
    ),
  ];
  const beauticianExtIds = [
    ...new Set(
      ledgers.map((l) => l.beauticianExternalId).filter((v): v is number => typeof v === 'number'),
    ),
  ];

  const dealerNameById = new Map<string, string>();
  const dealerNameByExt = new Map<string, string>();
  const storeNameById = new Map<string, string>();
  const storeNameByExt = new Map<string, string>();
  const beauticianNameByExt = new Map<string, string>();

  const tasks: Promise<void>[] = [];

  if ((dealerIds.length > 0 || dealerExtIds.length > 0) && prisma?.dealer?.findMany) {
    tasks.push(
      (async () => {
        const dealers = await prisma.dealer.findMany({
          where: {
            OR: [
              ...(dealerIds.length > 0 ? [{ id: { in: dealerIds } }] : []),
              ...(dealerExtIds.length > 0 ? [{ externalId: { in: dealerExtIds } }] : []),
            ],
          },
          select: { id: true, externalId: true, name: true },
        });
        for (const dealer of dealers ?? []) {
          if (!dealer?.name) continue;
          if (dealer.id) dealerNameById.set(String(dealer.id), dealer.name);
          if (dealer.externalId != null) {
            dealerNameByExt.set(String(dealer.externalId), dealer.name);
          }
        }
      })(),
    );
  }

  if ((storeIds.length > 0 || storeExtIds.length > 0) && prisma?.store?.findMany) {
    tasks.push(
      (async () => {
        const stores = await prisma.store.findMany({
          where: {
            OR: [
              ...(storeIds.length > 0 ? [{ id: { in: storeIds } }] : []),
              ...(storeExtIds.length > 0 ? [{ externalId: { in: storeExtIds } }] : []),
            ],
          },
          select: { id: true, externalId: true, name: true },
        });
        for (const store of stores ?? []) {
          if (!store?.name) continue;
          if (store.id) storeNameById.set(String(store.id), store.name);
          if (store.externalId != null) storeNameByExt.set(String(store.externalId), store.name);
        }
      })(),
    );
  }

  if (beauticianExtIds.length > 0 && prisma?.storeStaff?.findMany) {
    tasks.push(
      (async () => {
        const staffs = await prisma.storeStaff.findMany({
          where: { externalId: { in: beauticianExtIds } },
          select: { externalId: true, name: true },
        });
        for (const staff of staffs ?? []) {
          if (staff?.name && staff.externalId != null) {
            beauticianNameByExt.set(String(staff.externalId), staff.name);
          }
        }
      })(),
    );
  }

  await Promise.all(tasks);

  if (beauticianExtIds.length > 0 && prisma?.staffAccount?.findMany) {
    const unresolved = beauticianExtIds.filter((id) => !beauticianNameByExt.has(String(id)));
    if (unresolved.length > 0) {
      const accounts = await prisma.staffAccount.findMany({
        where: {
          OR: [
            { staffExtId: { in: unresolved } },
            ...unresolved.map((extId) => ({
              identities: { array_contains: { type: 'expert', extId } },
            })),
          ],
        },
        select: { staffExtId: true, name: true, identities: true },
      });
      for (const account of accounts ?? []) {
        if (!account?.name) continue;
        const idents = Array.isArray(account.identities) ? account.identities : [];
        for (const ident of idents) {
          const parsed = ident as { type?: unknown; extId?: unknown } | null;
          if (parsed?.type === 'expert' && typeof parsed.extId === 'number') {
            const key = String(parsed.extId);
            if (!beauticianNameByExt.has(key)) beauticianNameByExt.set(key, account.name);
          }
        }
        if (account.staffExtId != null) {
          const key = String(account.staffExtId);
          if (!beauticianNameByExt.has(key)) beauticianNameByExt.set(key, account.name);
        }
      }
    }
  }

  return ledgers.map((ledger) => {
    const dealerName =
      (ledger.dealerId ? dealerNameById.get(ledger.dealerId) : undefined) ??
      (ledger.dealerExternalId != null
        ? dealerNameByExt.get(String(ledger.dealerExternalId))
        : undefined) ??
      null;
    const storeName =
      (ledger.storeId ? storeNameById.get(ledger.storeId) : undefined) ??
      (ledger.storeExternalId != null
        ? storeNameByExt.get(String(ledger.storeExternalId))
        : undefined) ??
      null;
    const beauticianName =
      (ledger.beauticianExternalId != null
        ? beauticianNameByExt.get(String(ledger.beauticianExternalId))
        : undefined) ?? null;
    return { ...ledger, dealerName, storeName, beauticianName };
  });
}
