/** 分账管理共享展示元数据（与 @meiliclub/shared 枚举一一对应） */

export const BENEFICIARY_META: Record<string, { label: string; color: string }> = {
  DEALER: { label: '经销商', color: 'purple' },
  STORE: { label: '门店', color: 'blue' },
};

export const BENEFICIARY_OPTIONS = Object.entries(BENEFICIARY_META).map(([value, meta]) => ({
  value,
  label: meta.label,
}));

export const SCOPE_META: Record<string, { label: string; color: string }> = {
  DEFAULT: { label: '默认', color: 'default' },
  CATEGORY: { label: '按类目', color: 'geekblue' },
  PRODUCT: { label: '按商品', color: 'cyan' },
};

export const SCOPE_OPTIONS = Object.entries(SCOPE_META).map(([value, meta]) => ({
  value,
  label: meta.label,
}));

export const LEDGER_STATUS_META: Record<string, { label: string; color: string }> = {
  PENDING: { label: '待结算', color: 'processing' },
  SETTLED_OFFLINE: { label: '线下已结算', color: 'success' },
  VOID: { label: '已作废', color: 'default' },
};

export const LEDGER_STATUS_OPTIONS = Object.entries(LEDGER_STATUS_META).map(([value, meta]) => ({
  value,
  label: meta.label,
}));

export const STATEMENT_STATUS_META: Record<string, { label: string; color: string }> = {
  PENDING: { label: '待结算', color: 'processing' },
  SETTLED_OFFLINE: { label: '线下已结算', color: 'success' },
};

export const STATEMENT_STATUS_OPTIONS = Object.entries(STATEMENT_STATUS_META).map(
  ([value, meta]) => ({ value, label: meta.label }),
);

export const ORDER_SOURCE_META: Record<string, { label: string; color: string }> = {
  KF_SESSION: { label: 'KF 会话', color: 'blue' },
  MINIAPP: { label: '小程序', color: 'green' },
  ADMIN_MANUAL: { label: '后台手工', color: 'default' },
  POINTS_REDEEM: { label: '积分兑换', color: 'orange' },
  COUPON_REDEEM: { label: '兑换卡', color: 'purple' },
  STORE: { label: '门店收银', color: 'cyan' },
  STORE_COUPON: { label: '到店券', color: 'gold' },
};

export const ORDER_SOURCE_OPTIONS = Object.entries(ORDER_SOURCE_META).map(([value, meta]) => ({
  value,
  label: meta.label,
}));
