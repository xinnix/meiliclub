/**
 * 普通服务商分账 APIv3 请求体 / 响应解析纯函数。
 *
 * 路径与字段口径按微信支付 APIv3「普通服务商分账」标准：
 *   - 添加接收方：POST /v3/profitsharing/receivers/add
 *   - 请求分账：POST /v3/profitsharing/orders
 *   - 查询分账结果：GET /v3/profitsharing/orders/{out_order_no}
 *   - 解冻剩余资金：POST /v3/profitsharing/orders/unfreeze
 *   - 请求分账回退：POST /v3/profitsharing/return-orders
 *   - 查询分账回退结果：GET /v3/profitsharing/return-orders
 *   - 查询最大分账比例：GET /v3/profitsharing/merchant-configs/{sub_mchid}
 *   - 申请分账账单：GET /v3/profitsharing/bills
 *
 * 与连锁品牌分账（/v3/brand/profitsharing/*）的差异：
 *   - 请求分账 body 用 sub_mchid（出资子商户）+ unfreeze_unsplit，而不是 brand_mchid + finish；
 *   - appid 仅在接收方为个人 openid 时必填，商户号接收方可省略；
 *   - 添加接收方 name 必须 RSAES-OAEP 加密并携带 Wechatpay-Serial 头，relation_type 为 11 枚举。
 */

export interface StandardProfitSharingReceiverInput {
  /** 出资子商户号（普通服务商分账模式下的收款子商户） */
  subMchid: string;
  /** 服务商 AppID（必填） */
  appid: string;
  subAppid?: string;
  type: 'MERCHANT_ID' | 'PERSONAL_OPENID';
  account: string;
  /** 商户全称（MERCHANT_ID）/ 真实姓名（PERSONAL_OPENID）；明文由调用方加密 */
  name: string;
  relationType: string;
  /** relation_type=CUSTOM 时必填 */
  customRelation?: string;
}

export interface StandardProfitSharingReceiverPayload {
  sub_mchid: string;
  appid: string;
  sub_appid?: string;
  type: string;
  account: string;
  name: string;
  relation_type: string;
  custom_relation?: string;
}

export interface StandardProfitSharingReceiverResponse {
  type?: string;
  account?: string;
  name?: string;
  relation_type?: string;
  custom_relation?: string;
}

export interface StandardProfitSharingReceiverRequestInput extends Omit<
  StandardProfitSharingReceiverInput,
  'name'
> {
  name: string;
}

export interface StandardProfitSharingRequestInput {
  subMchid: string;
  /** 仅个人 openid 接收方必填；商户号接收方可不传 */
  appid?: string;
  subAppid?: string;
  transactionId: string;
  outOrderNo: string;
  receivers: {
    type: string;
    account: string;
    name: string;
    amount: number;
    description: string;
  }[];
  /** true = 分账后解冻剩余未分资金（对应品牌模式的 finish=true） */
  unfreezeUnsplit: boolean;
}

export interface StandardProfitSharingUnfreezeInput {
  subMchid: string;
  transactionId: string;
  outOrderNo: string;
  description: string;
}

export interface StandardProfitSharingReturnInput {
  subMchid: string;
  outOrderNo: string;
  orderId?: string;
  outReturnNo: string;
  returnMchid: string;
  amount: number;
  description: string;
}

export interface StandardProfitSharingMaxRatioResponse {
  sub_mchid?: string;
  max_ratio?: number;
}

/** 添加接收方请求体（name 需经 RSAES-OAEP 加密；加密策略由调用方注入） */
export function buildStandardProfitSharingReceiverBody(
  input: StandardProfitSharingReceiverRequestInput,
  encryptName: (plaintext: string) => string,
): StandardProfitSharingReceiverPayload {
  return {
    sub_mchid: input.subMchid,
    appid: input.appid,
    ...(input.subAppid ? { sub_appid: input.subAppid } : {}),
    type: input.type,
    account: input.account,
    name: encryptName(input.name),
    relation_type: input.relationType,
    ...(input.relationType === 'CUSTOM' && input.customRelation
      ? { custom_relation: input.customRelation }
      : {}),
  };
}

/** 请求分账请求体（receivers[].name 商户全称需经 RSAES-OAEP 加密） */
export function buildStandardProfitSharingRequestBody(
  input: StandardProfitSharingRequestInput,
  encryptName: (plaintext: string) => string,
): Record<string, unknown> {
  return {
    sub_mchid: input.subMchid,
    ...(input.appid ? { appid: input.appid } : {}),
    ...(input.subAppid ? { sub_appid: input.subAppid } : {}),
    transaction_id: input.transactionId,
    out_order_no: input.outOrderNo,
    receivers: input.receivers.map((receiver) => ({
      type: receiver.type,
      account: receiver.account,
      amount: receiver.amount,
      description: receiver.description,
      name: encryptName(receiver.name),
    })),
    unfreeze_unsplit: input.unfreezeUnsplit,
  };
}

/** 解冻剩余资金请求体 */
export function buildStandardProfitSharingUnfreezeBody(
  input: StandardProfitSharingUnfreezeInput,
): Record<string, unknown> {
  return {
    sub_mchid: input.subMchid,
    transaction_id: input.transactionId,
    out_order_no: input.outOrderNo,
    description: input.description,
  };
}

/** 请求分账回退请求体（微信分账单号 / 商户分账单号二选一，本实现固定传 out_order_no） */
export function buildStandardProfitSharingReturnBody(
  input: StandardProfitSharingReturnInput,
): Record<string, unknown> {
  return {
    sub_mchid: input.subMchid,
    ...(input.orderId ? { order_id: input.orderId } : {}),
    out_order_no: input.outOrderNo,
    out_return_no: input.outReturnNo,
    return_mchid: input.returnMchid,
    amount: input.amount,
    description: input.description,
  };
}
