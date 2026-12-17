/**
 * 连锁品牌分账 APIv3 请求体 / 响应解析纯函数。
 *
 * 字段口径以官方文档本地快照为准（逐字一致）：
 *   .agents/skills/wechatpay-payment-integration/assets/微信支付官网文档/APIv3/
 *   合作伙伴/品牌经营/连锁品牌分账/API列表/
 *   - 请求分账：POST /v3/brand/profitsharing/orders
 *   - 解冻剩余资金：POST /v3/brand/profitsharing/finish-order
 *   - 请求分账回退：POST /v3/brand/profitsharing/returnorders
 *
 * 注意：官方文档中 `brand_mchid` 为品牌主商户号（平台参数 WX_PAY_SUB_MCH_ID）、
 * `sub_mchid` 为订单收款方特约商户号（Order.paySubMchid，门店收款时即为门店商户号）。
 * 品牌收款（WX_PAY_COLLECT_MODE=BRAND，默认回落）时两者同值；门店收款（STORE）时二者不同值，
 * 请求分账 / 解冻 / 查单 / 回退 / 回退查询的 `sub_mchid` 一律传订单收款方（出资方）。
 */

export interface BrandProfitSharingReceiverPayload {
  type: string;
  account: string;
  name: string;
  amount: number;
  description: string;
}

export interface BrandProfitSharingRequestInput {
  brandMchid: string;
  subMchid: string;
  transactionId: string;
  outOrderNo: string;
  receivers: BrandProfitSharingReceiverPayload[];
  finish: boolean;
}

export interface BrandProfitSharingUnfreezeInput {
  subMchid: string;
  transactionId: string;
  outOrderNo: string;
  description: string;
}

export interface BrandProfitSharingReturnInput {
  subMchid: string;
  outOrderNo: string;
  orderId?: string;
  outReturnNo: string;
  returnMchid: string;
  amount: number;
  description: string;
}

export interface BrandProfitSharingReceiverResult {
  type?: string;
  account?: string;
  amount?: number;
  description?: string;
  result?: string;
  finish_time?: string;
  fail_reason?: string;
  detail_id?: string;
}

export interface BrandProfitSharingResponse {
  brand_mchid?: string;
  sub_mchid?: string;
  transaction_id?: string;
  out_order_no?: string;
  order_id?: string;
  receivers?: BrandProfitSharingReceiverResult[];
  status?: string;
  finish_amount?: number;
  finish_description?: string;
}

export interface BrandProfitSharingReturnResponse {
  sub_mchid?: string;
  order_id?: string;
  out_order_no?: string;
  out_return_no?: string;
  return_mchid?: string;
  amount?: number;
  return_no?: string;
  result?: string;
  fail_reason?: string;
  finish_time?: string;
}

export interface BrandProfitSharingUnfreezeResponse {
  sub_mchid?: string;
  transaction_id?: string;
  out_order_no?: string;
  order_id?: string;
}

export interface BrandProfitSharingRemainAmountResponse {
  transaction_id?: string;
  unsplit_amount?: number;
}

export interface BrandProfitSharingMaxRatioResponse {
  brand_mchid?: string;
  max_ratio?: number;
}

export interface BrandProfitSharingBillApplyResponse {
  hash_type?: string;
  hash_value?: string;
  download_url?: string;
}

/** 请求分账请求体（receivers[].name 商户全称需经 RSAES-OAEP 加密；加密策略由调用方注入） */
export function buildBrandProfitSharingRequestBody(
  input: BrandProfitSharingRequestInput,
  encryptName: (plaintext: string) => string,
): Record<string, unknown> {
  return {
    brand_mchid: input.brandMchid,
    sub_mchid: input.subMchid,
    transaction_id: input.transactionId,
    out_order_no: input.outOrderNo,
    receivers: input.receivers.map((receiver) => ({
      type: receiver.type,
      account: receiver.account,
      amount: receiver.amount,
      description: receiver.description,
      name: encryptName(receiver.name),
    })),
    finish: input.finish,
  };
}

/** 解冻剩余资金请求体 */
export function buildBrandProfitSharingUnfreezeBody(
  input: BrandProfitSharingUnfreezeInput,
): Record<string, unknown> {
  return {
    sub_mchid: input.subMchid,
    transaction_id: input.transactionId,
    out_order_no: input.outOrderNo,
    description: input.description,
  };
}

/** 请求分账回退请求体（微信分账单号 / 商户分账单号二选一，本实现固定传 out_order_no） */
export function buildBrandProfitSharingReturnBody(
  input: BrandProfitSharingReturnInput,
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

export type BrandProfitSharingEvaluationStatus = 'FINISHED' | 'FAILED' | 'PROCESSING';

export interface BrandProfitSharingEvaluation {
  status: BrandProfitSharingEvaluationStatus;
  /** 失败时首个接收方的 fail_reason 或兜底错误码 */
  errorCode?: string;
  errorMsg?: string;
}

/**
 * 根据请求分账/查询分账响应判定终态：
 *   - status=FINISHED 且全部接收方 result=SUCCESS → FINISHED
 *   - 任一接收方 result=CLOSED（或 status=FINISHED 但存在非 SUCCESS）→ FAILED
 *   - 其余（status=PROCESSING / 接收方仍有 PENDING）→ PROCESSING
 */
export function evaluateBrandProfitSharingResponse(
  response: BrandProfitSharingResponse | null | undefined,
): BrandProfitSharingEvaluation {
  const receivers = response?.receivers ?? [];
  const closed = receivers.find((r) => r.result === 'CLOSED');
  if (closed) {
    return {
      status: 'FAILED',
      errorCode: closed.fail_reason || 'RECEIVER_CLOSED',
      errorMsg: `接收方 ${closed.account ?? ''} 分账失败: ${closed.fail_reason || 'CLOSED'}`,
    };
  }
  const allSuccess = receivers.length > 0 && receivers.every((r) => r.result === 'SUCCESS');
  const wxStatus = (response?.status ?? '').toUpperCase();
  if (wxStatus === 'FINISHED') {
    if (allSuccess) return { status: 'FINISHED' };
    const nonSuccess = receivers.find((r) => r.result !== 'SUCCESS');
    return {
      status: 'FAILED',
      errorCode: nonSuccess?.fail_reason || 'RECEIVER_NOT_SUCCESS',
      errorMsg: `接收方 ${nonSuccess?.account ?? ''} 分账结果异常: ${nonSuccess?.result ?? 'UNKNOWN'}`,
    };
  }
  if (!wxStatus && allSuccess) return { status: 'FINISHED' };
  return { status: 'PROCESSING' };
}

export type BrandProfitSharingReturnEvaluation = {
  status: 'SUCCESS' | 'PROCESSING' | 'FAILED';
  failReason?: string;
};

/** 分账回退响应判定（同步接口，result 三态） */
export function evaluateBrandProfitSharingReturnResponse(
  response: BrandProfitSharingReturnResponse | null | undefined,
): BrandProfitSharingReturnEvaluation {
  const result = (response?.result ?? '').toUpperCase();
  if (result === 'SUCCESS') return { status: 'SUCCESS' };
  if (result === 'PROCESSING') return { status: 'PROCESSING' };
  return {
    status: 'FAILED',
    failReason: response?.fail_reason || result || 'UNKNOWN',
  };
}
