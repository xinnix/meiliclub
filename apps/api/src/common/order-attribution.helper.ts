import type { Prisma } from '@meiliclub/database';

/** 订单成交归属快照四字段（不含分账预留标记） */
export interface OrderAttributionFields {
  attributionStoreId: string | null;
  storeExternalId: number | null;
  dealerExternalId: number | null;
  beauticianExternalId: number | null;
}

/** 建单写入载荷：四项归属快照 + 分账预留标记（本批恒写 false） */
export interface OrderAttributionSnapshot extends OrderAttributionFields {
  profitSharable: false;
}

/** 门店实体最小切片（createStoreOrder / StoreCouponClaimService 传入） */
export interface AttributionStoreInput {
  id: string;
  externalId?: number | null;
  dealer?: { externalId?: number | null } | null;
}

/** 兼容 PrismaService 与 Prisma.TransactionClient 的查询客户端 */
export type OrderAttributionClient = Pick<Prisma.TransactionClient, 'channelBinding' | 'contact'>;

interface ActiveChannelBindingRow {
  storeId: string | null;
  dealerExternalId: number | null;
  store: {
    id: string;
    externalId: number | null;
    dealer: { externalId: number | null } | null;
  } | null;
  storeStaff: {
    externalId: number | null;
    isActive: boolean;
    storeId: string | null;
  } | null;
}

interface NullableLookupClient {
  channelBinding?: {
    findFirst?: (
      args: Prisma.ChannelBindingFindFirstArgs,
    ) => Promise<ActiveChannelBindingRow | null>;
  };
  contact?: {
    findUnique?: (args: Prisma.ContactFindUniqueArgs) => Promise<{ userId: string | null } | null>;
  };
}

/**
 * 门店收银台开单直接冻结的归属快照（开单时无用户，美容师置 null 等 claimOrder 补写）。
 */
export function buildStoreOrderAttributionSnapshot(
  store: AttributionStoreInput,
): OrderAttributionSnapshot {
  return {
    attributionStoreId: store.id,
    storeExternalId: store.externalId ?? null,
    dealerExternalId: store.dealer?.externalId ?? null,
    beauticianExternalId: null,
    profitSharable: false,
  };
}

/**
 * 仅在职（isActive）且属于生效门店的美容师可冻结进新单归属快照：
 * 不变量「美容师必须属于当前门店，否则不算/清空美容师」；停用/离职/跨店/所属门店为空均返回 null
 */
function activeStoreStaffExternalId(
  storeStaff:
    | { externalId: number | null; isActive: boolean; storeId: string | null }
    | null
    | undefined,
  effectiveStoreId: string | null,
): number | null {
  if (!storeStaff || !storeStaff.isActive) return null;
  if (effectiveStoreId == null || storeStaff.storeId !== effectiveStoreId) return null;
  return storeStaff.externalId ?? null;
}

/**
 * 解析订单成交归属快照（下单 / 到店券 / 认领共用）：
 * - 有 store 时以该 store 作为门店/经销商主口径，用户 ACTIVE ChannelBinding 补美容师与兜底 dealerExternalId；
 * - 无 store 时按 userId（未传且有 contactId 时反查 Contact.userId）读取用户 ACTIVE ChannelBinding 冻结四字段；
 * - 手写单测 mock 缺 channelBinding / contact 或查询无绑定时安全降级为 null。
 */
export async function resolveOrderAttributionSnapshot(
  client: OrderAttributionClient,
  opts: {
    userId?: string | null;
    contactId?: string | null;
    store?: AttributionStoreInput | null;
  },
): Promise<OrderAttributionSnapshot> {
  const lookup = client as unknown as NullableLookupClient;

  let effectiveUserId = opts.userId ?? null;
  if (!effectiveUserId && opts.contactId) {
    const contact =
      (await lookup.contact?.findUnique?.({
        where: { id: opts.contactId },
        select: { userId: true },
      })) ?? null;
    effectiveUserId = contact?.userId ?? null;
  }

  const binding = effectiveUserId
    ? ((await lookup.channelBinding?.findFirst?.({
        where: { userId: effectiveUserId, status: 'ACTIVE' },
        select: {
          storeId: true,
          dealerExternalId: true,
          store: {
            select: {
              id: true,
              externalId: true,
              dealer: { select: { externalId: true } },
            },
          },
          storeStaff: {
            select: { externalId: true, isActive: true, storeId: true },
          },
        },
      })) ?? null)
    : null;

  if (opts.store) {
    return {
      attributionStoreId: opts.store.id,
      storeExternalId: opts.store.externalId ?? null,
      dealerExternalId: opts.store.dealer?.externalId ?? binding?.dealerExternalId ?? null,
      // 生效门店为 opts.store：传入门店与 binding 不同店时不得带入 binding 的跨店美容师
      beauticianExternalId: activeStoreStaffExternalId(binding?.storeStaff, opts.store.id),
      profitSharable: false,
    };
  }

  return {
    attributionStoreId: binding?.storeId ?? null,
    storeExternalId: binding?.store?.externalId ?? null,
    dealerExternalId: binding?.dealerExternalId ?? binding?.store?.dealer?.externalId ?? null,
    beauticianExternalId: activeStoreStaffExternalId(binding?.storeStaff, binding?.storeId ?? null),
    profitSharable: false,
  };
}

/**
 * 计算 claimOrder 的空写补全补丁：
 * - 绝不覆盖下单时已冻结的任何非空字段；
 * - 若订单已冻结归属门店（如 STORE 单），不把用户绑定的其他门店的 storeExternalId / dealerExternalId 混写进来；
 * - 美容师仅在「同店」时补写：existing 无归属门店（且 snapshot 有门店）或两归属门店一致；跨店不补。
 */
export function buildAttributionBackfillPatch(
  existing: Partial<OrderAttributionFields>,
  snapshot: OrderAttributionFields,
): Partial<OrderAttributionFields> {
  const patch: Partial<OrderAttributionFields> = {};
  const hasFrozenStore = existing.attributionStoreId != null;
  const sameStore = !hasFrozenStore || snapshot.attributionStoreId === existing.attributionStoreId;
  // 美容师同店判定：无冻结门店时要求 snapshot 有门店；有冻结门店时要求归属门店一致
  const beauticianSameStore = hasFrozenStore
    ? snapshot.attributionStoreId === existing.attributionStoreId
    : snapshot.attributionStoreId != null;

  if (!hasFrozenStore && snapshot.attributionStoreId != null) {
    patch.attributionStoreId = snapshot.attributionStoreId;
  }
  if (existing.storeExternalId == null && sameStore && snapshot.storeExternalId != null) {
    patch.storeExternalId = snapshot.storeExternalId;
  }
  if (existing.dealerExternalId == null && sameStore && snapshot.dealerExternalId != null) {
    patch.dealerExternalId = snapshot.dealerExternalId;
  }
  if (
    existing.beauticianExternalId == null &&
    beauticianSameStore &&
    snapshot.beauticianExternalId != null
  ) {
    patch.beauticianExternalId = snapshot.beauticianExternalId;
  }

  return patch;
}
