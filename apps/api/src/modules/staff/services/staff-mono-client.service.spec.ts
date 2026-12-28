import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { StaffMonoClientService } from './staff-mono-client.service';
import {
  ItemcodeApiError,
  ItemcodeConfigError,
  ItemcodeNetworkError,
} from '../../itemcode/services/itemcode-client.service';
import { ITEMCODE_SIGN_HEADERS } from '@meiliclub/shared';
import { signRequest } from '../../itemcode/services/itemcode-signing';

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

  it("ITEMCODE_ENABLED='false'（字符串布尔）视为未启用，不得按 truthy 继续外呼", async () => {
    const s = makeService({ ...FULL_ENV, ITEMCODE_ENABLED: 'false' });
    await expect(s.queryCustomerActivity(1, '13800001111')).rejects.toThrow(ItemcodeConfigError);
    await expect(s.queryOverview(1)).rejects.toThrow(ItemcodeConfigError);
    await expect(s.queryGuideStores()).rejects.toThrow(ItemcodeConfigError);
    await expect(
      s.queryStoreMetrics({ dateStart: '2026-01-01', dateEnd: '2026-01-02' }),
    ).resolves.toBeNull();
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

describe('StaffMonoClientService.queryOverview（P1 今天页速览）', () => {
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
    await expect(s1.queryOverview(12)).rejects.toThrow(ItemcodeConfigError);
    const s2 = makeService({ ...FULL_ENV, ITEMCODE_APP_SECRET: undefined });
    await expect(s2.queryOverview(12)).rejects.toThrow(ItemcodeConfigError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('URL 走 /open/mall/query/overview，staffUserId 作操作人透传，聚合对象全字段解析', async () => {
    fetchMock.mockResolvedValueOnce(
      okResponse({
        stockTotal: 120,
        warningCount: 3,
        transfersInFlight: 2,
        soldTotal: 50,
        soldToday: 12,
        myPerformanceMonth: 7,
        mySalePoints: 1250,
      }),
    );
    const s = makeService(FULL_ENV);
    const res = await s.queryOverview(12);
    expect(res).toEqual({
      stockTotal: 120,
      warningCount: 3,
      transfersInFlight: 2,
      soldTotal: 50,
      soldToday: 12,
      myPerformanceMonth: 7,
      mySalePoints: 1250,
    });
    const [url] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.origin + url.pathname).toBe('https://mono.example.com/api/open/mall/query/overview');
    expect(Object.fromEntries(url.searchParams).staffUserId).toBe('12');
  });

  it('扩展字段缺失（老 mono）/ 数值列字符串 → null 与数字宽容解析', async () => {
    fetchMock.mockResolvedValueOnce(
      okResponse({ stockTotal: '10', warningCount: 0, soldToday: 4 }),
    );
    const s = makeService(FULL_ENV);
    const res = await s.queryOverview(12);
    expect(res).toEqual({
      stockTotal: 10,
      warningCount: 0,
      transfersInFlight: null,
      soldTotal: null,
      soldToday: 4,
      myPerformanceMonth: null,
      mySalePoints: null,
    });
  });

  it('错误分级沿用：403 → Scope；401 → Auth', async () => {
    const s = makeService(FULL_ENV);
    fetchMock.mockResolvedValueOnce(
      errResponse(403, { error: { code: 'SCOPE_DENIED', message: '不在范围内' } }),
    );
    const scopeErr = await s.queryOverview(12).catch((e) => e);
    expect(scopeErr.name).toBe('ItemcodeScopeError');
    fetchMock.mockResolvedValueOnce(
      errResponse(401, { error: { code: 'AUTH', message: '签名不匹配' } }),
    );
    const authErr = await s.queryOverview(12).catch((e) => e);
    expect(authErr.name).toBe('ItemcodeAuthError');
  });
});

describe('StaffMonoClientService.queryGuideOverview（item 103 美导巡店看板）', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  const MONO_PAYLOAD = {
    days: 30,
    generatedAt: '2026-12-20T02:00:00.000Z',
    summary: {
      guideCount: 1,
      activeGuideCount: 1,
      storeCount: 1,
      visitedStoreCount: 1,
      visitRate: 1,
    },
    guides: [
      {
        guideExtId: 301,
        name: '王小丽',
        guideCode: 'MD0301',
        phoneTail: '0001',
        status: 1,
        ownerType: 'DEALER',
        dealerId: 55,
        dealerName: '华东经销商',
        storeCount: 1,
        visitedStoreCount: 1,
        visitRate: 1,
        lastVisitAt: '2026-12-19T09:30:00.000Z',
      },
    ],
    stores: [
      {
        storeExtId: 88,
        name: '滨江银泰店',
        dealerId: 55,
        dealerName: '华东经销商',
        managingGuides: [
          {
            guideExtId: 301,
            name: '王小丽',
            ownerType: 'DEALER',
            visited: true,
            lastVisitAt: '2026-12-19T09:30:00.000Z',
          },
        ],
        visitCount: 1,
        visited: true,
        lastVisitAt: '2026-12-19T09:30:00.000Z',
      },
    ],
  };

  it('未启用/缺配置 → ItemcodeConfigError（不出网）', async () => {
    const s1 = makeService({ ...FULL_ENV, ITEMCODE_ENABLED: undefined });
    await expect(s1.queryGuideOverview(12)).rejects.toThrow(ItemcodeConfigError);
    const s2 = makeService({ ...FULL_ENV, ITEMCODE_API_URL: undefined });
    await expect(s2.queryGuideOverview(12)).rejects.toThrow(/缺少配置：ITEMCODE_API_URL/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('URL/入参拼装：days 缺省 30，dealerId 不传不拼；200 按契约解析', async () => {
    fetchMock.mockResolvedValueOnce(okResponse(MONO_PAYLOAD));
    const s = makeService(FULL_ENV);
    const res = await s.queryGuideOverview(12);
    expect(res).toEqual(MONO_PAYLOAD);
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.origin + url.pathname).toBe(
      'https://mono.example.com/api/open/mall/query/guide_overview',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({ staffUserId: '12', days: '30' });
    expect(init.method).toBe('GET');
  });

  it('dealerId 显式传入才拼；days 透传', async () => {
    fetchMock.mockResolvedValueOnce(okResponse(MONO_PAYLOAD));
    const s = makeService(FULL_ENV);
    await s.queryGuideOverview(12, { days: 7, dealerId: 55 });
    const [url] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(Object.fromEntries(url.searchParams)).toEqual({
      staffUserId: '12',
      days: '7',
      dealerId: '55',
    });
  });

  it('200 但响应不符合契约 → ItemcodeApiError(RESPONSE_INVALID)', async () => {
    fetchMock.mockResolvedValueOnce(okResponse({ days: 30 }));
    const s = makeService(FULL_ENV);
    const err = await s.queryGuideOverview(12).catch((e) => e);
    expect(err).toBeInstanceOf(ItemcodeApiError);
    expect(err.code).toBe('RESPONSE_INVALID');
  });

  it('错误分级：403 SCOPE_DENIED → ItemcodeScopeError；401 → Auth；500 → Api', async () => {
    const s = makeService(FULL_ENV);
    fetchMock.mockResolvedValueOnce(
      errResponse(403, { error: { code: 'SCOPE_DENIED', message: '范围外' } }),
    );
    const scopeErr = await s.queryGuideOverview(12, { dealerId: 99 }).catch((e) => e);
    expect(scopeErr.name).toBe('ItemcodeScopeError');
    expect(scopeErr.status).toBe(403);

    fetchMock.mockResolvedValueOnce(
      errResponse(401, { error: { code: 'SIGN_INVALID', message: '签名不匹配' } }),
    );
    const authErr = await s.queryGuideOverview(12).catch((e) => e);
    expect(authErr.name).toBe('ItemcodeAuthError');

    fetchMock.mockResolvedValueOnce(
      errResponse(500, { error: { code: 'INTERNAL', message: 'boom' } }),
    );
    const apiErr = await s.queryGuideOverview(12).catch((e) => e);
    expect(apiErr.name).toBe('ItemcodeApiError');
  });

  it('item 113：includeUnbound 仅 true 时以字符串 true 拼入 query；false 不拼', async () => {
    fetchMock.mockResolvedValueOnce(okResponse(MONO_PAYLOAD));
    const s = makeService(FULL_ENV);
    await s.queryGuideOverview(12, { days: 7, includeUnbound: true });
    const [url] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(Object.fromEntries(url.searchParams)).toEqual({
      staffUserId: '12',
      days: '7',
      includeUnbound: 'true',
    });

    fetchMock.mockResolvedValueOnce(okResponse(MONO_PAYLOAD));
    await s.queryGuideOverview(12, { days: 7, includeUnbound: false });
    const [url2] = fetchMock.mock.calls[1] as [URL, RequestInit];
    expect(Object.fromEntries(url2.searchParams)).toEqual({ staffUserId: '12', days: '7' });
  });
});

describe('StaffMonoClientService.queryGuideStores（item 124 美导与门店只读）', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  const MONO_PAYLOAD = {
    generatedAt: '2026-12-23T02:00:00.000Z',
    guides: [
      {
        guideExtId: 11,
        name: '张美导',
        guideCode: 'G0001',
        phoneTail: '8000',
        status: 1,
        ownerType: 'DEALER' as const,
        dealerId: 25,
        dealerName: '杭州地区经销',
        storeCount: 1,
        stores: [
          {
            storeExtId: 88,
            name: '滨江银泰店',
            dealerId: 25,
            dealerName: '杭州地区经销',
          },
        ],
      },
    ],
  };

  it('未启用/缺配置 → ItemcodeConfigError（不出网）', async () => {
    const s1 = makeService({ ...FULL_ENV, ITEMCODE_ENABLED: undefined });
    await expect(s1.queryGuideStores()).rejects.toThrow(ItemcodeConfigError);
    const s2 = makeService({ ...FULL_ENV, ITEMCODE_APP_SECRET: undefined });
    await expect(s2.queryGuideStores()).rejects.toThrow(/缺少配置：ITEMCODE_APP_SECRET/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('无过滤参数：不拼 query；签名 GET 10s 超时；200 按契约解析', async () => {
    fetchMock.mockResolvedValueOnce(okResponse(MONO_PAYLOAD));
    const s = makeService(FULL_ENV);
    const res = await s.queryGuideStores();
    expect(res).toEqual(MONO_PAYLOAD);
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.origin + url.pathname).toBe(
      'https://mono.example.com/api/open/mall/query/guide_stores',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({});
    expect(init.method).toBe('GET');
    expect(init.signal).toBeDefined();
    const headers = init.headers as Record<string, string>;
    for (const h of Object.values(ITEMCODE_SIGN_HEADERS)) expect(headers[h]).toBeTruthy();
  });

  it('dealerId / keyword 透传拼入 query（不传 staffUserId）', async () => {
    fetchMock.mockResolvedValueOnce(okResponse(MONO_PAYLOAD));
    const s = makeService(FULL_ENV);
    await s.queryGuideStores({ dealerId: 25, keyword: '银泰' });
    const [url] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(Object.fromEntries(url.searchParams)).toEqual({ dealerId: '25', keyword: '银泰' });
  });

  it('keyword 超长 → ZodError（出站前拦截，不出网）', async () => {
    const s = makeService(FULL_ENV);
    await expect(s.queryGuideStores({ keyword: 'x'.repeat(65) })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('200 但响应不符合契约 → ItemcodeApiError(RESPONSE_INVALID)', async () => {
    fetchMock.mockResolvedValueOnce(okResponse({ guides: 'nope' }));
    const s = makeService(FULL_ENV);
    const err = await s.queryGuideStores().catch((e) => e);
    expect(err).toBeInstanceOf(ItemcodeApiError);
    expect(err.code).toBe('RESPONSE_INVALID');
  });

  it('错误分级：403 SCOPE_DENIED → ItemcodeScopeError；401 → Auth；500 → Api', async () => {
    const s = makeService(FULL_ENV);
    fetchMock.mockResolvedValueOnce(
      errResponse(403, { error: { code: 'SCOPE_DENIED', message: '经销商不存在' } }),
    );
    const scopeErr = await s.queryGuideStores({ dealerId: 99 }).catch((e) => e);
    expect(scopeErr.name).toBe('ItemcodeScopeError');
    expect(scopeErr.status).toBe(403);
    expect(scopeErr.message).toContain('经销商不存在');

    fetchMock.mockResolvedValueOnce(
      errResponse(401, { error: { code: 'SIGN_INVALID', message: '签名不匹配' } }),
    );
    const authErr = await s.queryGuideStores().catch((e) => e);
    expect(authErr.name).toBe('ItemcodeAuthError');

    fetchMock.mockResolvedValueOnce(
      errResponse(500, { error: { code: 'INTERNAL', message: 'boom' } }),
    );
    const apiErr = await s.queryGuideStores().catch((e) => e);
    expect(apiErr.name).toBe('ItemcodeApiError');
    expect(apiErr.status).toBe(500);
  });

  it('传输失败重试一次后仍失败 → ItemcodeNetworkError', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNRESET'));
    const s = makeService(FULL_ENV);
    await expect(s.queryGuideStores()).rejects.toThrow(ItemcodeNetworkError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('StaffMonoClientService 写接口（item 113 set_stores / set_guides）', () => {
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
    await expect(s1.setGuideStores(12, 301, [88])).rejects.toThrow(ItemcodeConfigError);
    const s2 = makeService({ ...FULL_ENV, ITEMCODE_API_URL: undefined });
    await expect(s2.setStoreGuides(12, 88, [301])).rejects.toThrow(ItemcodeConfigError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('set_stores：POST 路径/JSON body/签名与 rawBody 一致，响应按契约解析', async () => {
    fetchMock.mockResolvedValueOnce(
      okResponse({ ok: true, guideExtId: 301, storeExtIds: [88, 89] }),
    );
    const s = makeService(FULL_ENV);
    const res = await s.setGuideStores(12, 301, [89, 88]);
    expect(res).toEqual({ ok: true, guideExtId: 301, storeExtIds: [88, 89] });

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.origin + url.pathname).toBe(
      'https://mono.example.com/api/open/mall/guide/set_stores',
    );
    expect(init.method).toBe('POST');
    expect(init.body).toBe(
      JSON.stringify({ staffUserId: 12, guideExtId: 301, storeExtIds: [89, 88] }),
    );
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    for (const h of Object.values(ITEMCODE_SIGN_HEADERS)) expect(headers[h]).toBeTruthy();
    // 签名必须对同一 rawBody 计算（与 mono 验签一致）
    expect(headers[ITEMCODE_SIGN_HEADERS.sign]).toBe(
      signRequest(
        FULL_ENV.ITEMCODE_APP_SECRET,
        FULL_ENV.ITEMCODE_APP_ID,
        headers[ITEMCODE_SIGN_HEADERS.timestamp],
        headers[ITEMCODE_SIGN_HEADERS.nonce],
        init.body as string,
      ),
    );
  });

  it('set_guides：POST 路径/JSON body，响应按契约解析', async () => {
    fetchMock.mockResolvedValueOnce(okResponse({ ok: true, storeExtId: 88, guideExtIds: [301] }));
    const s = makeService(FULL_ENV);
    const res = await s.setStoreGuides(12, 88, [302, 301]);
    expect(res).toEqual({ ok: true, storeExtId: 88, guideExtIds: [301] });
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.origin + url.pathname).toBe(
      'https://mono.example.com/api/open/mall/guide/set_guides',
    );
    expect(init.body).toBe(
      JSON.stringify({ staffUserId: 12, storeExtId: 88, guideExtIds: [302, 301] }),
    );
  });

  it('200 但响应不符合契约 → ItemcodeApiError(RESPONSE_INVALID)', async () => {
    fetchMock.mockResolvedValueOnce(okResponse({ ok: false }));
    const s = makeService(FULL_ENV);
    const err = await s.setGuideStores(12, 301, [88]).catch((e) => e);
    expect(err).toBeInstanceOf(ItemcodeApiError);
    expect(err.code).toBe('RESPONSE_INVALID');
  });

  it('错误分级：403 → ItemcodeScopeError；422 → Api 422；500 → Api；传输失败 → Network（不重试）', async () => {
    const s = makeService(FULL_ENV);

    fetchMock.mockResolvedValueOnce(
      errResponse(403, { error: { code: 'SCOPE_DENIED', message: '范围外' } }),
    );
    const scopeErr = await s.setGuideStores(12, 301, [88]).catch((e) => e);
    expect(scopeErr.name).toBe('ItemcodeScopeError');
    expect(scopeErr.status).toBe(403);

    fetchMock.mockResolvedValueOnce(
      errResponse(422, { error: { code: 'INVALID_PARAM', message: '门店不存在' } }),
    );
    const invalidErr = await s.setStoreGuides(12, 88, [999]).catch((e) => e);
    expect(invalidErr).toBeInstanceOf(ItemcodeApiError);
    expect(invalidErr.status).toBe(422);
    expect(invalidErr.message).toContain('门店不存在');

    fetchMock.mockResolvedValueOnce(
      errResponse(500, { error: { code: 'INTERNAL', message: 'boom' } }),
    );
    const apiErr = await s.setGuideStores(12, 301, [88]).catch((e) => e);
    expect(apiErr.name).toBe('ItemcodeApiError');
    expect(apiErr.status).toBe(500);

    fetchMock.mockRejectedValueOnce(new Error('ECONNRESET'));
    await expect(s.setGuideStores(12, 301, [88])).rejects.toThrow(ItemcodeNetworkError);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});

describe('StaffMonoClientService.queryStoreMetrics（H1+H2 门店健康度，失败不 block）', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  /** mono 真实形状载荷（数值 id 序列化字符串 + 业务键名，M3-P0 教训） */
  const MONO_PAYLOAD = {
    items: [
      {
        dealerExternalId: '88',
        metrics: {
          performanceAmountFen: null, // mono 无金额数据源恒 null（mono worker 实况 2026-12-10）
          stockCouponRedeemedCount: 3,
          soldCount: 12,
          soldAmountFen: null,
          pointsBalanceTotal: 4000,
          scanCount: null,
        },
      },
      { dealerExternalId: '89', metrics: {} },
    ],
    meta: { missingMetrics: ['performanceAmountFen', 'soldAmountFen'] },
  };

  it('未启用/缺配置 → null（不 throw 不出网），快照照常出分', async () => {
    const s1 = makeService({ ...FULL_ENV, ITEMCODE_ENABLED: undefined });
    await expect(
      s1.queryStoreMetrics({ dateStart: '2026-12-09', dateEnd: '2026-12-09' }),
    ).resolves.toBeNull();
    const s2 = makeService({ ...FULL_ENV, ITEMCODE_APP_SECRET: undefined });
    await expect(
      s2.queryStoreMetrics({ dateStart: '2026-12-09', dateEnd: '2026-12-09' }),
    ).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('200 + 真实载荷 → 逐指标 nullish 保留；dealerExternalIds 逗号连接单键传输', async () => {
    fetchMock.mockResolvedValueOnce(okResponse(MONO_PAYLOAD));
    const s = makeService(FULL_ENV);
    const r = await s.queryStoreMetrics({
      dateStart: '2026-12-09',
      dateEnd: '2026-12-09',
      dealerExternalIds: ['88', '89'],
    });
    expect(r?.items).toHaveLength(2);
    expect(r?.items[0]?.metrics?.scanCount).toBeNull();
    expect(r?.items[1]?.metrics).toEqual({});
    expect(r?.meta?.missingMetrics).toEqual(['performanceAmountFen', 'soldAmountFen']);
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain('/open/mall/query/store_metrics');
    expect(url).toContain('dateStart=2026-12-09');
    expect(url).toContain('dealerExternalIds=88%2C89');
    // 签名协议照六类先例
    expect(fetchMock.mock.calls[0][1].method).toBe('GET');
  });

  it('非 200 → null（log warn 不 throw）', async () => {
    fetchMock.mockResolvedValueOnce(errResponse(500, { error: { code: 'X', message: 'boom' } }));
    const s = makeService(FULL_ENV);
    await expect(
      s.queryStoreMetrics({ dateStart: '2026-12-09', dateEnd: '2026-12-09' }),
    ).resolves.toBeNull();
  });

  it('传输层失败（含重试）→ null', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    const s = makeService(FULL_ENV);
    await expect(
      s.queryStoreMetrics({ dateStart: '2026-12-09', dateEnd: '2026-12-09' }),
    ).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2); // RETRY_LIMIT=1
  });

  it('响应整体非对象契约 → null（顶层无 catch，异常兜回 null）', async () => {
    fetchMock.mockResolvedValueOnce(okResponse('not-an-object'));
    const s = makeService(FULL_ENV);
    await expect(
      s.queryStoreMetrics({ dateStart: '2026-12-09', dateEnd: '2026-12-09' }),
    ).resolves.toBeNull();
  });
});

describe('StaffMonoClientService.bindWecomIdentity（企微身份绑定写回）', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it('未启用/缺配置 → ItemcodeConfigError（不出网）', async () => {
    const req = { wecomUserId: 'zhangxl', mobile: '13800000001' };
    await expect(
      makeService({ ...FULL_ENV, ITEMCODE_ENABLED: 'false' }).bindWecomIdentity(req),
    ).rejects.toThrow(ItemcodeConfigError);
    await expect(
      makeService({ ...FULL_ENV, ITEMCODE_API_URL: undefined }).bindWecomIdentity(req),
    ).rejects.toThrow(ItemcodeConfigError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('请求体非法（缺 mobile / 空白 userid）→ 出站前拦截', async () => {
    const s = makeService(FULL_ENV);
    await expect(s.bindWecomIdentity({ wecomUserId: 'zhangxl', mobile: '' })).rejects.toThrow();
    await expect(
      s.bindWecomIdentity({ wecomUserId: '  ', mobile: '13800000001' }),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('POST /open/mall/staff/bind_wecom_identity：签名/rawBody/可选 matchedExpertId、成功响应解析', async () => {
    fetchMock.mockResolvedValueOnce(
      okResponse({ ok: true, personId: 9001, staffId: 12, matchedBy: 'expert_id' }),
    );
    const s = makeService(FULL_ENV);
    const res = await s.bindWecomIdentity({
      wecomUserId: 'zhangxl',
      mobile: '13800000001',
      matchedExpertId: 301,
    });
    expect(res).toEqual({ ok: true, personId: 9001, staffId: 12, matchedBy: 'expert_id' });

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.origin + url.pathname).toBe(
      'https://mono.example.com/api/open/mall/staff/bind_wecom_identity',
    );
    expect(init.method).toBe('POST');
    expect(init.body).toBe(
      JSON.stringify({ wecomUserId: 'zhangxl', mobile: '13800000001', matchedExpertId: 301 }),
    );
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    for (const h of Object.values(ITEMCODE_SIGN_HEADERS)) expect(headers[h]).toBeTruthy();
    expect(headers[ITEMCODE_SIGN_HEADERS.sign]).toBe(
      signRequest(
        FULL_ENV.ITEMCODE_APP_SECRET,
        FULL_ENV.ITEMCODE_APP_ID,
        headers[ITEMCODE_SIGN_HEADERS.timestamp],
        headers[ITEMCODE_SIGN_HEADERS.nonce],
        init.body as string,
      ),
    );
    expect(init.signal).toBeTruthy();
  });

  it('业务失败（HTTP 200 ok=false + reason）按契约返回，不抛异常', async () => {
    fetchMock.mockResolvedValueOnce(okResponse({ ok: false, reason: 'NO_PERSON_MATCH' }));
    const s = makeService(FULL_ENV);
    await expect(
      s.bindWecomIdentity({ wecomUserId: 'zhangxl', mobile: '13800000001' }),
    ).resolves.toEqual({ ok: false, reason: 'NO_PERSON_MATCH' });
  });

  it('200 但响应不符合契约 → ItemcodeApiError(RESPONSE_INVALID)', async () => {
    fetchMock.mockResolvedValueOnce(okResponse({ ok: false, reason: 'NOT_A_REASON' }));
    const s = makeService(FULL_ENV);
    const err = await s
      .bindWecomIdentity({ wecomUserId: 'zhangxl', mobile: '13800000001' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ItemcodeApiError);
    expect(err.code).toBe('RESPONSE_INVALID');
  });

  it('错误分级：403 → Scope；401 → Auth；422/500 → Api；传输失败 → Network（不重试）', async () => {
    const s = makeService(FULL_ENV);
    const req = { wecomUserId: 'zhangxl', mobile: '13800000001' };

    fetchMock.mockResolvedValueOnce(
      errResponse(403, { error: { code: 'SCOPE_DENIED', message: '缺少 write:person_bind' } }),
    );
    const scopeErr = await s.bindWecomIdentity(req).catch((e) => e);
    expect(scopeErr.name).toBe('ItemcodeScopeError');
    expect(scopeErr.status).toBe(403);

    fetchMock.mockResolvedValueOnce(
      errResponse(401, { error: { code: 'SIGN_INVALID', message: '签名错误' } }),
    );
    const authErr = await s.bindWecomIdentity(req).catch((e) => e);
    expect(authErr.name).toBe('ItemcodeAuthError');

    fetchMock.mockResolvedValueOnce(
      errResponse(422, { error: { code: 'INVALID_PARAM', message: '参数错误' } }),
    );
    const apiErr = await s.bindWecomIdentity(req).catch((e) => e);
    expect(apiErr).toBeInstanceOf(ItemcodeApiError);
    expect(apiErr.status).toBe(422);

    fetchMock.mockRejectedValueOnce(new Error('ETIMEDOUT'));
    await expect(s.bindWecomIdentity(req)).rejects.toThrow(ItemcodeNetworkError);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});

describe('StaffMonoClientService.sendStaffWecomNotify（统一员工企微通知推送）', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  const baseReq = {
    wecomUserId: 'zhangxl',
    msgType: 'template_card' as const,
    title: '新顾客绑定',
    body: '顾客「小美」已绑定为您的新顾客（滨江店）',
    appid: 'wx379969ae538733fc',
    page: 'pages/customer/detail?id=user_1',
    brandId: 1,
    brandName: '美丽俱乐部',
  };

  it('未启用/缺配置 → ItemcodeConfigError（不出网）', async () => {
    await expect(
      makeService({ ...FULL_ENV, ITEMCODE_ENABLED: 'false' }).sendStaffWecomNotify(baseReq),
    ).rejects.toThrow(ItemcodeConfigError);
    await expect(
      makeService({ ...FULL_ENV, ITEMCODE_APP_SECRET: undefined }).sendStaffWecomNotify(baseReq),
    ).rejects.toThrow(/缺少配置：ITEMCODE_APP_SECRET/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('请求体非法（空 title / 非法 avatarUrl）→ 出站前拦截', async () => {
    const s = makeService(FULL_ENV);
    await expect(s.sendStaffWecomNotify({ ...baseReq, title: '   ' })).rejects.toThrow();
    await expect(s.sendStaffWecomNotify({ ...baseReq, avatarUrl: 'not-a-url' })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('POST /open/mall/notify/staff-wecom：签名/rawBody 一致，成功与 FALLBACK_TEXT 透传解析', async () => {
    fetchMock.mockResolvedValueOnce(okResponse({ status: 'SENT' }));
    const s = makeService(FULL_ENV);
    const res = await s.sendStaffWecomNotify(baseReq);
    expect(res).toEqual({ status: 'SENT' });

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.origin + url.pathname).toBe(
      'https://mono.example.com/api/open/mall/notify/staff-wecom',
    );
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify(baseReq));
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    for (const h of Object.values(ITEMCODE_SIGN_HEADERS)) expect(headers[h]).toBeTruthy();
    expect(headers[ITEMCODE_SIGN_HEADERS.sign]).toBe(
      signRequest(
        FULL_ENV.ITEMCODE_APP_SECRET,
        FULL_ENV.ITEMCODE_APP_ID,
        headers[ITEMCODE_SIGN_HEADERS.timestamp],
        headers[ITEMCODE_SIGN_HEADERS.nonce],
        init.body as string,
      ),
    );

    fetchMock.mockResolvedValueOnce(
      okResponse({
        status: 'SENT',
        error: 'FALLBACK_TEXT: 卡片被拒(errcode=90207)，已降级纯文本发送',
      }),
    );
    await expect(s.sendStaffWecomNotify(baseReq)).resolves.toEqual({
      status: 'SENT',
      error: 'FALLBACK_TEXT: 卡片被拒(errcode=90207)，已降级纯文本发送',
    });
  });

  it('200 但响应不符合契约 → ItemcodeApiError(RESPONSE_INVALID)', async () => {
    fetchMock.mockResolvedValueOnce(okResponse({ status: 'UNKNOWN' }));
    const s = makeService(FULL_ENV);
    const err = await s.sendStaffWecomNotify(baseReq).catch((e) => e);
    expect(err).toBeInstanceOf(ItemcodeApiError);
    expect(err.code).toBe('RESPONSE_INVALID');
  });

  it('错误分级：403 → ItemcodeScopeError；401 → Auth；422/500 → Api；网络失败 → Network（不重试）', async () => {
    const s = makeService(FULL_ENV);

    fetchMock.mockResolvedValueOnce(
      errResponse(403, { error: { code: 'SCOPE_DENIED', message: '缺少 write:staff_notify' } }),
    );
    const scopeErr = await s.sendStaffWecomNotify(baseReq).catch((e) => e);
    expect(scopeErr.name).toBe('ItemcodeScopeError');
    expect(scopeErr.status).toBe(403);

    fetchMock.mockResolvedValueOnce(
      errResponse(401, { error: { code: 'SIGN_INVALID', message: '签名错误' } }),
    );
    const authErr = await s.sendStaffWecomNotify(baseReq).catch((e) => e);
    expect(authErr.name).toBe('ItemcodeAuthError');

    fetchMock.mockResolvedValueOnce(
      errResponse(500, { error: { code: 'INTERNAL', message: '上游失败' } }),
    );
    const apiErr = await s.sendStaffWecomNotify(baseReq).catch((e) => e);
    expect(apiErr).toBeInstanceOf(ItemcodeApiError);
    expect(apiErr.status).toBe(500);

    fetchMock.mockRejectedValueOnce(new Error('ECONNRESET'));
    await expect(s.sendStaffWecomNotify(baseReq)).rejects.toThrow(ItemcodeNetworkError);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
