/**
 * 订单级收款方路由（批 4A）
 *
 * 平台参数 `WX_PAY_COLLECT_MODE`：
 * - `BRAND`（默认）：全部订单由品牌主子公司的特约商户号（`WX_PAY_SUB_MCH_ID`）收款（现状）；
 * - `STORE`：订单归属门店为独立主体（Merchant 存在、`subMchid` 非空、`isDirectOperated=false`）
 *   时由门店特约商户号收款（连锁品牌分账「门店独立收款」）；
 *   无归属 / 直营同主体 / 门店缺商户号回落品牌户。
 *
 * 仅 `WX_PAY_MODE=partner` 时 `STORE` 生效；direct 模式恒为 null（零变化）。
 */

export type PayCollectMode = 'BRAND' | 'STORE';

export interface PayeeMerchantSlice {
  subMchid?: string | null;
  isDirectOperated?: boolean | null;
}

export interface PayeeStoreSlice {
  id?: string;
  merchant?: PayeeMerchantSlice | null;
}

export type PayeeResolutionReason =
  | 'DIRECT'
  | 'BRAND_MODE'
  | 'COLLECT_MODE_NOT_PARTNER'
  | 'STORE_PAYEE'
  | 'NO_STORE'
  | 'DIRECT_OPERATED'
  | 'STORE_MERCHANT_MISSING';

export interface PayeeResolution {
  /** 收款特约商户号；direct 模式恒为 null */
  subMchid: string | null;
  source: 'DIRECT' | 'BRAND' | 'STORE';
  reason: PayeeResolutionReason;
  /** 需要调用方记录的日志级别（门店路由相关回落/告警） */
  logLevel?: 'info' | 'warn';
}

/** 归一化收款方模式：仅显式 STORE 生效，其余（含空/非法值）一律 BRAND */
export function normalizeCollectMode(raw: string | null | undefined): PayCollectMode {
  return (raw || '').trim().toUpperCase() === 'STORE' ? 'STORE' : 'BRAND';
}

/**
 * 纯函数：按支付模式、收款方模式和订单归属门店信息决定收款方 sub_mchid。
 * 不做 IO，便于单测与复用（mall prepay 与回调核验）。
 */
export function decidePayeeSubMchid(input: {
  payMode: 'direct' | 'partner';
  collectMode?: string | null;
  brandSubMchid?: string | null;
  /** 订单归属门店标识（attributionStoreId 或 storeExternalId）：非空代表有门店归属 */
  attributionStoreKey?: string | number | null;
  /** 归属门店（含 Merchant 切片）；仅 STORE 模式查询 */
  store?: PayeeStoreSlice | null;
}): PayeeResolution {
  const brand = (input.brandSubMchid || '').trim() || null;
  const requested = normalizeCollectMode(input.collectMode);

  if (input.payMode !== 'partner') {
    // direct 模式零变化：不参与服务商收款方路由；STORE 配置无效并告警
    if (requested === 'STORE') {
      return {
        subMchid: null,
        source: 'DIRECT',
        reason: 'COLLECT_MODE_NOT_PARTNER',
        logLevel: 'warn',
      };
    }
    return { subMchid: null, source: 'DIRECT', reason: 'DIRECT' };
  }

  if (requested !== 'STORE') {
    return { subMchid: brand, source: 'BRAND', reason: 'BRAND_MODE' };
  }

  if (input.attributionStoreKey == null || input.attributionStoreKey === '') {
    return { subMchid: brand, source: 'BRAND', reason: 'NO_STORE', logLevel: 'info' };
  }

  const merchant = input.store?.merchant ?? null;
  if (!merchant) {
    return { subMchid: brand, source: 'BRAND', reason: 'STORE_MERCHANT_MISSING', logLevel: 'warn' };
  }
  if (merchant.isDirectOperated === true) {
    return { subMchid: brand, source: 'BRAND', reason: 'DIRECT_OPERATED', logLevel: 'info' };
  }

  const storeSubMchid = (merchant.subMchid || '').trim();
  if (merchant.isDirectOperated !== false || !storeSubMchid) {
    return { subMchid: brand, source: 'BRAND', reason: 'STORE_MERCHANT_MISSING', logLevel: 'warn' };
  }

  return { subMchid: storeSubMchid, source: 'STORE', reason: 'STORE_PAYEE' };
}

interface StoreLookupClient {
  store?: {
    findUnique?: (args: any) => Promise<any>;
  } | null;
}

/**
 * 按订单归属快照查询门店及其 Merchant（attributionStoreId 优先，其次 storeExternalId）。
 * 兼容 mock 客户端缺 store 方法时安全降级为 null。
 */
export async function findAttributionStore(
  client: StoreLookupClient | null | undefined,
  order: {
    attributionStoreId?: string | null;
    storeExternalId?: number | null;
  },
): Promise<PayeeStoreSlice | null> {
  const store = client?.store;
  if (!store?.findUnique) return null;
  const select = {
    id: true,
    merchant: { select: { subMchid: true, isDirectOperated: true } },
  } as const;

  if (order.attributionStoreId) {
    return (await store.findUnique({ where: { id: order.attributionStoreId }, select })) ?? null;
  }
  if (order.storeExternalId != null) {
    return (
      (await store.findUnique({ where: { externalId: order.storeExternalId }, select })) ?? null
    );
  }
  return null;
}

/**
 * 回调权威核验：先比对订单快照；快照为空（存量单 / 直连）时才允许
 * 回调 sub_mchid 等于品牌主商户号（WX_PAY_SUB_MCH_ID）或该单归属门店 Merchant 的 subMchid。
 * 无回调 sub_mchid（直连模式）直接放行。
 */
export function isCallbackSubMchidAllowed(input: {
  callbackSubMchid?: string | null;
  orderSnapshotSubMchid?: string | null;
  brandSubMchid?: string | null;
  storeMerchantSubMchid?: string | null;
}): boolean {
  const callback = (input.callbackSubMchid || '').trim();
  if (!callback) return true;

  const snapshot = (input.orderSnapshotSubMchid || '').trim();
  if (snapshot) return snapshot === callback;

  const brand = (input.brandSubMchid || '').trim();
  if (brand && callback === brand) return true;

  const store = (input.storeMerchantSubMchid || '').trim();
  if (store && callback === store) return true;

  return false;
}
