import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ChannelGuideStoresService,
  CHANNEL_GUIDE_STORES_ERRORS,
} from './channel-guide-stores.service';
import { BusinessException, ForbiddenBusinessException } from '../../../core/exceptions';
import {
  ItemcodeApiError,
  ItemcodeAuthError,
  ItemcodeConfigError,
  ItemcodeNetworkError,
} from '../../itemcode/services/itemcode-client.service';

const RESPONSE = {
  generatedAt: '2026-12-23T02:00:00.000Z',
  guides: [],
};

function createService() {
  const monoClient = { queryGuideStores: vi.fn(async () => RESPONSE) };
  const service = new ChannelGuideStoresService(monoClient as any);
  return { service, monoClient };
}

describe('ChannelGuideStoresService（管理端美导与门店只读）', () => {
  let ctx: ReturnType<typeof createService>;
  beforeEach(() => {
    ctx = createService();
  });

  it('正常取数：入参透传给 queryGuideStores 并原样返回响应', async () => {
    const result = await ctx.service.list({ dealerId: 25, keyword: '银泰' });
    expect(ctx.monoClient.queryGuideStores).toHaveBeenCalledWith({ dealerId: 25, keyword: '银泰' });
    expect(result).toEqual(RESPONSE);
  });

  it('无入参也透传 undefined（由 mono client 决定缺省）', async () => {
    await ctx.service.list();
    expect(ctx.monoClient.queryGuideStores).toHaveBeenCalledWith(undefined);
  });

  it('上游 403 SCOPE_DENIED → ForbiddenBusinessException（403）', async () => {
    ctx.monoClient.queryGuideStores.mockRejectedValueOnce(
      new ItemcodeApiError('经销商不存在', 'SCOPE_DENIED', 403),
    );
    const err = await ctx.service.list({ dealerId: 99 }).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenBusinessException);
    expect(err.getStatus()).toBe(403);
    expect(err.errorCode).toBe(CHANNEL_GUIDE_STORES_ERRORS.SCOPE_DENIED);
    expect(err.message).toContain('经销商不存在');
  });

  it('配置缺失 → 503 + 平台参数配置提示', async () => {
    ctx.monoClient.queryGuideStores.mockRejectedValueOnce(
      new ItemcodeConfigError('一物一码对接缺少配置：ITEMCODE_APP_SECRET'),
    );
    const err = await ctx.service.list().catch((e) => e);
    expect(err).toBeInstanceOf(BusinessException);
    expect(err.getStatus()).toBe(503);
    expect(err.errorCode).toBe(CHANNEL_GUIDE_STORES_ERRORS.CONFIG_MISSING);
    expect(err.message).toContain('ITEMCODE_APP_SECRET');
    expect(err.message).toContain('平台参数');
  });

  it('上游 401 鉴权失败 → 502', async () => {
    ctx.monoClient.queryGuideStores.mockRejectedValueOnce(
      new ItemcodeAuthError('SIGN_INVALID', '签名不匹配'),
    );
    const err = await ctx.service.list().catch((e) => e);
    expect(err).toBeInstanceOf(BusinessException);
    expect(err.getStatus()).toBe(502);
    expect(err.errorCode).toBe(CHANNEL_GUIDE_STORES_ERRORS.UPSTREAM_AUTH);
  });

  it('上游 500 / 传输失败 → 503', async () => {
    ctx.monoClient.queryGuideStores.mockRejectedValueOnce(
      new ItemcodeApiError('服务内部错误', 'INTERNAL', 500),
    );
    const err1 = await ctx.service.list().catch((e) => e);
    expect(err1).toBeInstanceOf(BusinessException);
    expect(err1.getStatus()).toBe(503);
    expect(err1.errorCode).toBe(CHANNEL_GUIDE_STORES_ERRORS.UPSTREAM_UNAVAILABLE);

    ctx.monoClient.queryGuideStores.mockRejectedValueOnce(
      new ItemcodeNetworkError('一物一码查询失败（传输层）'),
    );
    const err2 = await ctx.service.list().catch((e) => e);
    expect(err2.getStatus()).toBe(503);
    expect(err2.errorCode).toBe(CHANNEL_GUIDE_STORES_ERRORS.UPSTREAM_UNAVAILABLE);
  });

  it('非 Itemcode 异常原样抛出', async () => {
    const boom = new Error('unexpected');
    ctx.monoClient.queryGuideStores.mockRejectedValueOnce(boom);
    await expect(ctx.service.list()).rejects.toBe(boom);
  });
});
