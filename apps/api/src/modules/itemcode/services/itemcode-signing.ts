import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';
import {
  buildSignaturePayload,
  ITEMCODE_SIGN_HEADERS,
  SIGN_TIMESTAMP_WINDOW_SECONDS,
} from '@meiliclub/shared';

/**
 * 一物一码开放通道请求签名（契约见 @meiliclub/shared open-mall-contract）。
 *
 * 铁律：签名即发送 —— rawBody 必须是与 fetch body 逐字节相同的字符串，
 * 禁止「先序列化签名、发送前再序列化一次」（键序/空白差异会导致对方验签失败）。
 */

/** SHA-256 hex（小写）。无 body 时传空串 */
export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/** 计算 X-Sign：HMAC_SHA256(secret, appId\n timestamp\n nonce\n sha256(rawBody))，hex 小写 */
export function signRequest(
  secret: string,
  appId: string,
  timestamp: string,
  nonce: string,
  rawBody: string,
): string {
  const payload = buildSignaturePayload(appId, timestamp, nonce, sha256Hex(rawBody));
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

/** 组装一次出站请求的全部签名头（timestamp 为 unix 秒；nonce/requestId 每次新生成） */
export function buildSignedHeaders(
  secret: string,
  appId: string,
  rawBody: string,
  now: () => number = Date.now,
): Record<string, string> {
  const timestamp = String(Math.floor(now() / 1000));
  const nonce = randomUUID();
  return {
    [ITEMCODE_SIGN_HEADERS.appId]: appId,
    [ITEMCODE_SIGN_HEADERS.timestamp]: timestamp,
    [ITEMCODE_SIGN_HEADERS.nonce]: nonce,
    [ITEMCODE_SIGN_HEADERS.sign]: signRequest(secret, appId, timestamp, nonce, rawBody),
    [ITEMCODE_SIGN_HEADERS.requestId]: randomUUID(),
  };
}

// ============================================
// 入站验签（反向通知 claim.revoked：中台 → 商城，同一套签名协议反向使用）
// ============================================

/** 验签失败原因；返回 null = 验签通过（本包 tsconfig 关 strictNullChecks，字面量判别联合不窄化，故用 null 而非 {ok} 形状） */
export type VerifySignFailure =
  | 'MISSING_HEADER' // 缺签名头
  | 'TIMESTAMP_INVALID' // 时间戳非整数秒
  | 'SIGN_EXPIRED' // 超出 ±5 分钟窗
  | 'SIGN_INVALID'; // 重算 HMAC 不符（常数时间比较）

/**
 * 验证入站请求签名。headers 取 Express 原始头（大小写不敏感场景由 Nest 传入小写或原样均可，
 * 这里按标准头名取，HTTP 头本就大小写不敏感）。rawBody 必须是请求体原文——
 * Nest 侧用 raw-body 中间件缓存原文后再交给 JSON 解析（见 OpenNotifyController）。
 *
 * 防重放：时间窗 + 业务层 eventId 幂等（收件箱唯一索引）。nonce 对称校验
 * （10 分钟不可重复）随反向通道联调补齐，见契约文件说明。
 */
export function verifySignedHeaders(params: {
  secret: string;
  appId: string;
  headers: Record<string, string | string[] | undefined>;
  rawBody: string;
  nowSeconds?: number;
}): VerifySignFailure | null {
  // HTTP 头大小写不敏感，Node http 会把 req.headers 键名统一小写（Nest @Headers() 透传原样），
  // 这里按小写视图查找，兼容调用方传原始大小写（单测/mock）或 Express 小写键（真实流量）
  const lowerHeaders: Record<string, string | string[] | undefined> = {};
  for (const [k, v] of Object.entries(params.headers)) {
    lowerHeaders[k.toLowerCase()] = v;
  }
  const h = (name: string): string | undefined => {
    const v = lowerHeaders[name.toLowerCase()];
    return Array.isArray(v) ? v[0] : v;
  };
  const headerAppId = h(ITEMCODE_SIGN_HEADERS.appId);
  const timestamp = h(ITEMCODE_SIGN_HEADERS.timestamp);
  const nonce = h(ITEMCODE_SIGN_HEADERS.nonce);
  const sign = h(ITEMCODE_SIGN_HEADERS.sign);

  // appId 必须与凭据一致（一品牌一套，配置里只有一个 appId）
  if (!headerAppId || headerAppId !== params.appId || !timestamp || !nonce || !sign) {
    return 'MISSING_HEADER';
  }
  if (!/^\d+$/.test(timestamp)) {
    return 'TIMESTAMP_INVALID';
  }
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > SIGN_TIMESTAMP_WINDOW_SECONDS) {
    return 'SIGN_EXPIRED';
  }

  const expected = signRequest(params.secret, params.appId, timestamp, nonce, params.rawBody);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(sign, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return 'SIGN_INVALID';
  }
  return null;
}
