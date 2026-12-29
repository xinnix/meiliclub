/**
 * 订单级收款方路由（分账规则驱动）
 *
 * 收款主体由订单命中的分账规则 payeeType 决定（PRODUCT > CATEGORY > DEFAULT，按当前时间取生效规则）：
 * - `BRAND`（品牌收款）/ 未命中任何规则：全部订单由品牌主子公司的特约商户号
 *   （`WX_PAY_SUB_MCH_ID`）收款；
 * - `STORE`（门店收款）：订单归属门店为独立主体（Merchant 存在、`subMchid` 非空、`isDirectOperated=false`）
 *   时由门店特约商户号收款（连锁品牌分账「门店独立收款」）；
 *   无归属 / 直营同主体 / 门店缺商户号回落品牌户并记日志。
 *
 * 仅 `WX_PAY_MODE=partner` 时 `STORE` 生效；direct 模式恒为 null（零变化）。
 * 已退役平台全局参数 WX_PAY_COLLECT_MODE，不再读取。
 */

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
  | 'BRAND_RULE'
  | 'RULE_NOT_PARTNER'
  | 'BRAND_SHARING_DISABLED'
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

/**
 * 归一化规则声明的收款主体：仅显式 STORE / BRAND 生效；
 * 未命中规则 / 缺省 / 非法值一律返回 null（调用方按 BRAND 处理）。
 */
export function normalizeRulePayeeType(raw: string | null | undefined): 'BRAND' | 'STORE' | null {
  const v = (raw || '').trim().toUpperCase();
  if (v === 'STORE') return 'STORE';
  if (v === 'BRAND') return 'BRAND';
  return null;
}

/**
 * 纯函数：按支付模式、命中规则声明的收款主体和订单归属门店信息决定收款方 sub_mchid。
 * 不做 IO，便于单测与复用（mall prepay 与回调核验）。
 */
export function decidePayeeSubMchid(input: {
  payMode: 'direct' | 'partner';
  /**
   * 是否开启连锁品牌分账（WX_PAY_BRAND_SHARING_ENABLED）：false（普通服务商分账）时
   * 不支持门店独立收款，规则 STORE 一律回落品牌子商户并记告警；缺省 true 兼容既有调用口径。
   */
  brandSharingEnabled?: boolean;
  /** 命中分账规则声明的收款主体；null / undefined = 未命中规则（一律 BRAND） */
  rulePayeeType?: string | null;
  brandSubMchid?: string | null;
  /** 订单归属门店标识（attributionStoreId 或 storeExternalId）：非空代表有门店归属 */
  attributionStoreKey?: string | number | null;
  /** 归属门店（含 Merchant 切片）；仅规则 STORE 时查询 */
  store?: PayeeStoreSlice | null;
}): PayeeResolution {
  const brand = (input.brandSubMchid || '').trim() || null;
  const requested = normalizeRulePayeeType(input.rulePayeeType);

  if (input.payMode !== 'partner') {
    // direct 模式零变化：不参与服务商收款方路由；规则 STORE 无效并告警
    if (requested === 'STORE') {
      return {
        subMchid: null,
        source: 'DIRECT',
        reason: 'RULE_NOT_PARTNER',
        logLevel: 'warn',
      };
    }
    return { subMchid: null, source: 'DIRECT', reason: 'DIRECT' };
  }

  if (requested !== 'STORE') {
    // 规则 BRAND 或未命中规则：品牌户收款
    return { subMchid: brand, source: 'BRAND', reason: 'BRAND_RULE' };
  }

  if (input.brandSharingEnabled === false) {
    // 普通服务商分账模式只支持单一收款子商户：不路由门店独立收款，回落品牌户并告警
    return {
      subMchid: brand,
      source: 'BRAND',
      reason: 'BRAND_SHARING_DISABLED',
      logLevel: 'warn',
    };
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
