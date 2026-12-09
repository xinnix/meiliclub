import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { StaffMonoClientService } from './staff-mono-client.service';
import {
  ItemcodeApiError,
  ItemcodeConfigError,
  ItemcodeNetworkError,
} from '../../itemcode/services/itemcode-client.service';
import { ITEMCODE_SIGN_HEADERS } from '@meiliclub/shared';

/**
 * M3-C staff-mono-client 出站查询单测：配置守卫、customer_activity 的
 * URL/入参拼装（staffUserId/phone/分页透传）、签名头、错误分级（403 范围/401 鉴权/传输重试）。
 * fetch 全局 mock；buildSignedHeaders 走真实实现（HMAC 本地计算，不出网）。
 */
function makeService(settings: Record<string, string | undefined>) {
  return new StaffMonoClientService({ get: (k: string) => settings[k] } as any);
}

const FULL_ENV = {
  ITEMCODE_ENABLED: 'true',
  ITEMCODE_API_URL: 'https://mono.example.com/api',
  ITEMCODE_APP_ID: 'mall_test',
  ITEMCODE_APP_SECRET: 's3cret',
};

function okResponse(json: unknown) {
  return { ok: true, status: 200, json: async () => json } as Response;
}
function errResponse(status: number, json: unknown) {
  return { ok: status < 400, status, json: async () => json } as Response;
}

describe('StaffMonoClientService（M3-C mono 只读查询出站）', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it('未启用/缺配置 → ItemcodeConfigError（不出网）', async () => {
    const s1 = makeService({ ...FULL_ENV, ITEMCODE_ENABLED: undefined });
    await expect(s1.queryCustomerActivity(1, '13800001111')).rejects.toThrow(ItemcodeConfigError);

    const s2 = makeService({ ...FULL_ENV, ITEMCODE_APP_SECRET: undefined });
    await expect(s2.queryCustomerActivity(1, '13800001111')).rejects.toThrow(
      /缺少配置：ITEMCODE_APP_SECRET/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('customer_activity：URL 与入参拼装正确 + 签名头齐备', async () => {
    fetchMock.mockResolvedValueOnce(okResponse({ page: 1, size: 20, total: 0, rows: [] }));
    const s = makeService(FULL_ENV);
    const res = await s.queryCustomerActivity(649, '13900002222', { page: 2, size: 50 });

    expect(res).toEqual({ page: 1, size: 20, total: 0, rows: [] });
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.origin + url.pathname).toBe(
      'https://mono.example.com/api/open/mall/query/customer_activity',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      staffUserId: '649',
      phone: '13900002222',
      page: '2',
      size: '50',
    });
    expect(init.method).toBe('GET');
    const headers = init.headers as Record<string, string>;
    for (const h of Object.values(ITEMCODE_SIGN_HEADERS)) expect(headers[h]).toBeTruthy();
  });

  it('phone 缺失/过短 → ZodError（出站前拦截）', async () => {
    const s = makeService(FULL_ENV);
    await expect(s.queryCustomerActivity(649, '')).rejects.toThrow();
    await expect(s.queryCustomerActivity(649, '12345')).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('错误分级：403 SCOPE_DENIED → ItemcodeScopeError；401 → Auth；500 → Api；超 rows 非数组 → 契约错', async () => {
    const s = makeService(FULL_ENV);

    fetchMock.mockResolvedValueOnce(
      errResponse(403, { error: { code: 'SCOPE_DENIED', message: '该顾客不在您的数据范围内' } }),
    );
    const scopeErr = await s.queryCustomerActivity(1, '13900003333').catch((e) => e);
    expect(scopeErr).toBeInstanceOf(ItemcodeApiError);
    expect(scopeErr.name).toBe('ItemcodeScopeError');
    expect(scopeErr.message).toContain('不在您的数据范围内');

    fetchMock.mockResolvedValueOnce(
      errResponse(401, { error: { code: 'SIGN_INVALID', message: '签名不匹配' } }),
    );
    const authErr = await s.queryCustomerActivity(1, '13800001111').catch((e) => e);
    expect(authErr.name).toBe('ItemcodeAuthError');
    expect(authErr.message).toContain('签名不匹配');

    fetchMock.mockResolvedValueOnce(
      errResponse(500, { error: { code: 'INTERNAL', message: '服务内部错误' } }),
    );
    const apiErr = await s.queryCustomerActivity(1, '13800001111').catch((e) => e);
    expect(apiErr.name).toBe('ItemcodeApiError');
    expect(apiErr.message).toContain('服务内部错误');

    fetchMock.mockResolvedValueOnce(okResponse({ page: 1, size: 20, total: 1, rows: 'nope' }));
    await expect(s.queryCustomerActivity(1, '13800001111')).rejects.toThrow(/不符合契约/);
  });

  it('传输失败重试一次后仍失败 → ItemcodeNetworkError（共 2 次尝试）', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNRESET'));
    const s = makeService(FULL_ENV);
    await expect(s.queryCustomerActivity(1, '13800001111')).rejects.toThrow(ItemcodeNetworkError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
