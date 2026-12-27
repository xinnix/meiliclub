/** 分账管理共享展示元数据（与 @meiliclub/shared 枚举一一对应） */

export const BENEFICIARY_META: Record<string, { label: string; color: string }> = {
  DEALER: { label: '经销商', color: 'purple' },
  STORE: { label: '门店', color: 'blue' },
  BEAUTICIAN: { label: '美容师', color: 'magenta' },
  BRAND: { label: '品牌', color: 'gold' },
};

export const BENEFICIARY_OPTIONS = Object.entries(BENEFICIARY_META).map(([value, meta]) => ({
  value,
  label: meta.label,
}));

/** 订单收款方语义（对齐 ProfitSharingPayeeType） */
export const PAYEE_TYPE_META: Record<string, { label: string; color: string }> = {
  BRAND: { label: '品牌收款', color: 'default' },
  STORE: { label: '门店收款', color: 'cyan' },
};

export const PAYEE_TYPE_OPTIONS = Object.entries(PAYEE_TYPE_META).map(([value, meta]) => ({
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

/** 结算批次状态（对齐 ProfitSharingBatchStatus） */
export const SETTLEMENT_BATCH_STATUS_META: Record<string, { label: string; color: string }> = {
  DRAFT: { label: '待开票', color: 'orange' },
  INVOICED: { label: '待放行', color: 'blue' },
  EXECUTING: { label: '执行中', color: 'processing' },
  SETTLED: { label: '已结算', color: 'success' },
  PARTIAL_FAILED: { label: '部分失败', color: 'red' },
  CANCELLED: { label: '已取消', color: 'default' },
};

export const SETTLEMENT_BATCH_STATUS_OPTIONS = Object.entries(SETTLEMENT_BATCH_STATUS_META).map(
  ([value, meta]) => ({ value, label: meta.label }),
);

/** 批次受益方（仅 DEALER / STORE / BEAUTICIAN，不含 BRAND） */
export const SETTLEMENT_BATCH_BENEFICIARY_META: Record<string, { label: string; color: string }> = {
  DEALER: { label: '经销商', color: 'purple' },
  STORE: { label: '门店', color: 'blue' },
  BEAUTICIAN: { label: '美容师', color: 'magenta' },
};

export const SETTLEMENT_BATCH_BENEFICIARY_OPTIONS = Object.entries(
  SETTLEMENT_BATCH_BENEFICIARY_META,
).map(([value, meta]) => ({ value, label: meta.label }));

/** 结算方式（对齐 ProfitSharingBatchSettlementMethod） */
export const SETTLEMENT_METHOD_META: Record<string, { label: string; color: string }> = {
  OFFLINE: { label: '线下打款', color: 'green' },
  WX_PROFIT_SHARING: { label: '微信分账', color: 'blue' },
};

/** 单条流水某受益方份额结算状态（对齐 ProfitSharingShareSettleState） */
export const SHARE_SETTLE_STATE_META: Record<string, { label: string; color: string }> = {
  PENDING: { label: '待结', color: 'processing' },
  IN_BATCH: { label: '在批', color: 'blue' },
  SETTLED: { label: '已结', color: 'success' },
  VOID: { label: '作废', color: 'default' },
};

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

/** 真实分账执行记录状态（第 3 步 3B；对齐 ProfitSharingOrderStatus） */
export const PROFIT_SHARING_ORDER_STATUS_META: Record<string, { label: string; color: string }> = {
  PENDING: { label: '待发起', color: 'orange' },
  REQUESTED: { label: '已请求', color: 'blue' },
  FINISHED: { label: '分账完成', color: 'green' },
  FAILED: { label: '分账失败', color: 'red' },
  UNFREEZE_REQUESTED: { label: '解冻请求中', color: 'blue' },
  UNFROZEN: { label: '已解冻', color: 'green' },
  UNFREEZE_FAILED: { label: '解冻失败', color: 'red' },
  CANCELLED: { label: '已取消', color: 'default' },
};

export const PROFIT_SHARING_ORDER_STATUS_OPTIONS = Object.entries(
  PROFIT_SHARING_ORDER_STATUS_META,
).map(([value, meta]) => ({ value, label: meta.label }));

/** 分账回退状态（对齐 ProfitSharingReturnStatus） */
export const PROFIT_SHARING_RETURN_STATUS_META: Record<string, { label: string; color: string }> = {
  PENDING: { label: '待处理', color: 'orange' },
  PROCESSING: { label: '处理中', color: 'blue' },
  SUCCESS: { label: '回退成功', color: 'green' },
  FAILED: { label: '回退失败', color: 'red' },
  CANCELLED: { label: '已取消', color: 'default' },
};

export const PROFIT_SHARING_RETURN_STATUS_OPTIONS = Object.entries(
  PROFIT_SHARING_RETURN_STATUS_META,
).map(([value, meta]) => ({ value, label: meta.label }));

/** 分账账单状态（对齐 ProfitSharingBillStatus） */
export const PROFIT_SHARING_BILL_STATUS_META: Record<string, { label: string; color: string }> = {
  APPLIED: { label: '已申请', color: 'blue' },
  DOWNLOADED: { label: '已下载', color: 'geekblue' },
  CHECKED: { label: '已核对', color: 'green' },
  FAILED: { label: '失败', color: 'red' },
};

export const PROFIT_SHARING_BILL_STATUS_OPTIONS = Object.entries(
  PROFIT_SHARING_BILL_STATUS_META,
).map(([value, meta]) => ({ value, label: meta.label }));

/** 分账账单类型（后端当前仅落 PROFIT_SHARING） */
export const PROFIT_SHARING_BILL_TYPE_META: Record<string, string> = {
  PROFIT_SHARING: '分账账单',
};

export const PROFIT_SHARING_BILL_TYPE_OPTIONS = Object.entries(PROFIT_SHARING_BILL_TYPE_META).map(
  ([value, label]) => ({ value, label }),
);

/** 引擎启用态提示（关闭时统一文案；不绑定具体收款方口径） */
export const PROFIT_SHARING_DISABLED_HINT =
  '未开启真实分账，开启前需配置服务商参数与分账接收方商户号';

/** 订单收款方说明（规则驱动的资金进入主体） */
export const PROFIT_SHARING_PAYEE_HINT =
  '收款方口径：支付时按订单商品/类目命中分账规则的「资金进入主体（payeeType）」决定收款特约商户号；未命中规则一律品牌主商户号收款；规则声明 STORE 且归属门店为独立主体时由门店特约商户号收款，无归属/直营/缺商户号回落品牌户';

/** 单条规则多级比例合计口径提示 */
export const RULE_RATE_TOTAL_HINT =
  '一条规则 = 资金进入主体（收款主体）+ 其余三方比例：收款方得余款、该列恒为 0；单列 ≤ min(上限, 50%)，非余款方三列合计 ≤ 分账上限（默认 50%）：品牌收款校验 经销商+门店+美容师，门店收款校验 品牌+经销商+美容师';
