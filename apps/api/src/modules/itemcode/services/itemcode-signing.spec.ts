import { describe, expect, it } from 'vitest';
import { ITEMCODE_SIGN_HEADERS } from '@meiliclub/shared';
import { buildSignedHeaders, sha256Hex, signRequest } from './itemcode-signing';

/**
 * 固定向量：由 node crypto 独立算出后钉死在这里。
 * 任何签名实现改动导致向量不匹配 = 破坏了与 mono 侧的互操作，必须两边同步改契约。
 */
const V = {
  appId: 'meiliclub-test',
  secret: 'test-secret-000',
  timestamp: '1764481200',
  nonce: 'nonce-0001',
  rawBody: '{"code":"LLF2026000100123456","claimRequestId":"9f1c2a34-5b6d-4e7f-8a90-1b2c3d4e5f60"}',
  bodyHash: '1768835780e65335b3c67db618362a823b357cb3e55a679bc7d08f72a17f7deb',
  emptyBodyHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  signWithBody: '7c322b926e701858892323ef76b7cdb5283c4af47e5405a58d068cf3374d48ca',
  signEmptyBody: 'f14408268d945154b5d0368ae069373f10c26ca8b7d0d39902a8269250bd3867',
};

describe('itemcode-signing', () => {
  it('SHA-256 与独立向量一致（含空串）', () => {
    expect(sha256Hex(V.rawBody)).toBe(V.bodyHash);
    expect(sha256Hex('')).toBe(V.emptyBodyHash);
  });

  it('X-Sign 与独立 HMAC 向量一致（有 body）', () => {
    expect(signRequest(V.secret, V.appId, V.timestamp, V.nonce, V.rawBody)).toBe(V.signWithBody);
  });

  it('X-Sign 与独立 HMAC 向量一致（GET 空 body）', () => {
    expect(signRequest(V.secret, V.appId, V.timestamp, V.nonce, '')).toBe(V.signEmptyBody);
  });

  it('签名对各输入敏感（任一输入变化 → 签名变化）', () => {
    const base = signRequest(V.secret, V.appId, V.timestamp, V.nonce, V.rawBody);
    expect(signRequest(V.secret, V.appId, V.timestamp, 'nonce-2', V.rawBody)).not.toBe(base);
    expect(signRequest(V.secret, V.appId, '1764481201', V.nonce, V.rawBody)).not.toBe(base);
    expect(signRequest(V.secret, V.appId, V.timestamp, V.nonce, V.rawBody + ' ')).not.toBe(base);
    expect(signRequest('{{SECRET_ejvhkjew}}', V.appId, V.timestamp, V.nonce, V.rawBody)).not.toBe(
      base,
    );
    expect(signRequest(V.secret, 'other-app', V.timestamp, V.nonce, V.rawBody)).not.toBe(base);
  });

  it('buildSignedHeaders 产出全部协议头，且签名可用同一 rawBody 复算', () => {
    const headers = buildSignedHeaders(V.secret, V.appId, V.rawBody, () => 1764481200000);
    expect(headers[ITEMCODE_SIGN_HEADERS.appId]).toBe(V.appId);
    expect(headers[ITEMCODE_SIGN_HEADERS.timestamp]).toBe('1764481200');
    expect(headers[ITEMCODE_SIGN_HEADERS.nonce]).toBeTruthy();
    expect(headers[ITEMCODE_SIGN_HEADERS.requestId]).toBeTruthy();
    expect(headers[ITEMCODE_SIGN_HEADERS.sign]).toBe(
      signRequest(V.secret, V.appId, '1764481200', headers[ITEMCODE_SIGN_HEADERS.nonce], V.rawBody),
    );
  });

  it('每次调用 nonce/requestId 不重复（防重放前提）', () => {
    const a = buildSignedHeaders(V.secret, V.appId, '');
    const b = buildSignedHeaders(V.secret, V.appId, '');
    expect(a[ITEMCODE_SIGN_HEADERS.nonce]).not.toBe(b[ITEMCODE_SIGN_HEADERS.nonce]);
    expect(a[ITEMCODE_SIGN_HEADERS.requestId]).not.toBe(b[ITEMCODE_SIGN_HEADERS.requestId]);
  });
});
