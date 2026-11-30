import { createHash, createHmac, randomUUID } from 'crypto';
import { buildSignaturePayload, ITEMCODE_SIGN_HEADERS } from '@meiliclub/shared';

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
