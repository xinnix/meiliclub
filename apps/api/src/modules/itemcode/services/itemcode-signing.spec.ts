import { describe, expect, it } from 'vitest';
import { ITEMCODE_SIGN_HEADERS } from '@meiliclub/shared';
import {
  buildSignedHeaders,
  sha256Hex,
  signRequest,
  verifySignedHeaders,
  type VerifySignFailure,
} from './itemcode-signing';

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

  describe('verifySignedHeaders（入站反向通知验签）', () => {
    const headersOf = (over: Record<string, string> = {}) => ({
      [ITEMCODE_SIGN_HEADERS.appId]: V.appId,
      [ITEMCODE_SIGN_HEADERS.timestamp]: V.timestamp,
      [ITEMCODE_SIGN_HEADERS.nonce]: 'nonce-in-1',
      [ITEMCODE_SIGN_HEADERS.sign]: signRequest(
        V.secret,
        V.appId,
        V.timestamp,
        'nonce-in-1',
        V.rawBody,
      ),
      ...over,
    });

    it('合法签名通过（时间戳在 ±5 分钟窗内）', () => {
      // V.timestamp=1764481200 对应 2026-01-30 前后，nowSeconds 取同秒
      expect(
        verifySignedHeaders({
          secret: V.secret,
          appId: V.appId,
          headers: headersOf(),
          rawBody: V.rawBody,
          nowSeconds: 1764481200,
        }),
      ).toBeNull();
    });

    it('Express 真实流量：req.headers 键名全小写 → 仍应通过（大小写不敏感查找）', () => {
      // 回归：真实 HTTP 头被 Node 统一小写成 x-app-id 等，精确取键会误判 MISSING_HEADER
      const signed = headersOf();
      const lowercased = Object.fromEntries(
        Object.entries(signed).map(([k, v]) => [k.toLowerCase(), v]),
      );
      expect(lowercased['x-app-id']).toBeDefined();
      expect(
        verifySignedHeaders({
          secret: V.secret,
          appId: V.appId,
          headers: lowercased,
          rawBody: V.rawBody,
          nowSeconds: 1764481200,
        }),
      ).toBeNull();
    });

    it('rawBody 与签名所用原文不一致 → SIGN_INVALID', () => {
      const r = verifySignedHeaders({
        secret: V.secret,
        appId: V.appId,
        headers: headersOf(),
        rawBody: V.rawBody + ' ',
        nowSeconds: 1764481200,
      });
      expect(r).toBe('SIGN_INVALID');
    });

    it('secret 错 → SIGN_INVALID；appId 不符或缺头 → MISSING_HEADER', () => {
      expect(
        verifySignedHeaders({
          secret: 'wrong-secret',
          appId: V.appId,
          headers: headersOf(),
          rawBody: V.rawBody,
          nowSeconds: 1764481200,
        }),
      ).toBe('SIGN_INVALID');
      expect(
        verifySignedHeaders({
          secret: V.secret,
          appId: 'other-app',
          headers: headersOf(),
          rawBody: V.rawBody,
          nowSeconds: 1764481200,
        }),
      ).toBe('MISSING_HEADER');
      const headers = headersOf();
      delete headers[ITEMCODE_SIGN_HEADERS.sign];
      expect(
        verifySignedHeaders({
          secret: V.secret,
          appId: V.appId,
          headers,
          rawBody: V.rawBody,
          nowSeconds: 1764481200,
        }),
      ).toBe('MISSING_HEADER');
    });

    it('超 ±5 分钟窗 → SIGN_EXPIRED；时间戳非整数秒 → TIMESTAMP_INVALID', () => {
      const expectReason = (reason: VerifySignFailure, nowSeconds: number, ts?: string) => {
        expect(
          verifySignedHeaders({
            secret: V.secret,
            appId: V.appId,
            headers: headersOf(ts ? { [ITEMCODE_SIGN_HEADERS.timestamp]: ts } : {}),
            rawBody: ts ? V.rawBody : V.rawBody,
            nowSeconds,
          }),
        ).toBe(reason);
      };
      expectReason('SIGN_EXPIRED', 1764481200 + 301);
      expectReason('SIGN_EXPIRED', 1764481200 - 301);
      expectReason('TIMESTAMP_INVALID', 1764481200, 'not-a-number');
    });

    it('边界值恰好 ±300 秒仍在窗内', () => {
      for (const delta of [-300, 0, 300]) {
        expect(
          verifySignedHeaders({
            secret: V.secret,
            appId: V.appId,
            headers: headersOf(),
            rawBody: V.rawBody,
            nowSeconds: 1764481200 + delta,
          }),
        ).toBeNull();
      }
    });
  });
});
