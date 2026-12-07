import { describe, expect, it } from 'vitest';
import {
  buildStoreVisitToken,
  createStoreVisitToken,
  parseStoreVisitToken,
  signStoreVisitCode,
  verifyStoreVisitToken,
} from './store-coupon.js';

/**
 * 券码契约固定向量（方案 §五：HMAC_SHA256(secret, orderNo) 前 16 字节 hex）。
 * 期望值由 node:crypto 独立算出后钉死，防止实现漂移；改动算法必须同步改向量。
 */
describe('to-store coupon code', () => {
  it('固定向量：test-secret / WS20261207ABCDEF', async () => {
    await expect(signStoreVisitCode('test-secret', 'WS20261207ABCDEF')).resolves.toBe(
      '5d25d44ef5bfad4c7bf1ade193c569f7',
    );
  });

  it('固定向量：prod-secret / WS20261208K7M2QP', async () => {
    await expect(signStoreVisitCode('prod-secret', 'WS20261208K7M2QP')).resolves.toBe(
      'c29aa00d0b9999acc568e0430598bbc4',
    );
  });

  it('token = 订单号.券码，可解析回原值', async () => {
    const token = await createStoreVisitToken('test-secret', 'WS20261207ABCDEF');

    expect(token).toBe('WS20261207ABCDEF.5d25d44ef5bfad4c7bf1ade193c569f7');
    expect(parseStoreVisitToken(token)).toEqual({
      orderNo: 'WS20261207ABCDEF',
      code: '5d25d44ef5bfad4c7bf1ade193c569f7',
    });
  });

  it('验签：正确密钥通过并返回订单号', async () => {
    const token = buildStoreVisitToken(
      'WS20261207ABCDEF',
      await signStoreVisitCode('test-secret', 'WS20261207ABCDEF'),
    );

    await expect(verifyStoreVisitToken('test-secret', token)).resolves.toBe('WS20261207ABCDEF');
  });

  it('验签：错误密钥 / 篡改码 / 非法结构一律拒绝', async () => {
    const token = await createStoreVisitToken('test-secret', 'WS20261207ABCDEF');

    await expect(verifyStoreVisitToken('another-secret', token)).resolves.toBeNull();
    await expect(
      verifyStoreVisitToken('test-secret', `${token.slice(0, -1)}0`),
    ).resolves.toBeNull();
    await expect(verifyStoreVisitToken('test-secret', 'no-separator')).resolves.toBeNull();
    await expect(verifyStoreVisitToken('test-secret', 'WS20261207ABCDEF.A.B')).resolves.toBeNull();
    await expect(verifyStoreVisitToken('', token)).resolves.toBeNull();
  });
});
