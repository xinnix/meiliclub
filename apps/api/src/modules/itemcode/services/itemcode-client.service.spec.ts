import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ITEMCODE_SIGN_HEADERS,
  EXAMPLE_DEALERS_PAGE,
  EXAMPLE_CLAIM_RESULT,
} from '@meiliclub/shared';
import { signRequest } from './itemcode-signing';
import {
  ItemcodeApiError,
  ItemcodeAuthError,
  ItemcodeBrandMismatchError,
  ItemcodeClientService,
  ItemcodeConfigError,
  ItemcodeConflictError,
  ItemcodeNetworkError,
} from './itemcode-client.service';

/** SettingsService 测试替身：只实现 get()，值可注入 */
function makeSettings(values: Record<string, string>) {
  return { get: (key: string) => values[key] } as unknown as never;
}

const FULL_CONFIG = {
  ITEMCODE_ENABLED: 'true',
  ITEMCODE_API_URL: 'https://itemcode.test/',
  ITEMCODE_APP_ID: 'meiliclub-test',
  ITEMCODE_APP_SECRET: 'test-secret-000',
};

function makeClient(values: Record<string, string> = FULL_CONFIG) {
  return new ItemcodeClientService(makeSettings(values));
}

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('itemcode-client 配置门禁', () => {
  it('开关关闭时直接拒绝，不出站', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const client = makeClient({ ...FULL_CONFIG, ITEMCODE_ENABLED: 'false' });
    await expect(client.dictPage('dealers')).rejects.toBeInstanceOf(ItemcodeConfigError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('缺少凭据时报告缺失项', () => {
    const client = makeClient({ ITEMCODE_ENABLED: 'true', ITEMCODE_API_URL: 'https://x' });
    expect(client.configGaps()).toEqual(['ITEMCODE_APP_ID', 'ITEMCODE_APP_SECRET']);
    expect(makeClient().configGaps()).toEqual([]);
  });
});

describe('itemcode-client 出站行为', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('GET 请求带全部签名头，query 正确拼接，空 body 参与 GET 签名', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(200, EXAMPLE_DEALERS_PAGE));
    vi.stubGlobal('fetch', fetchSpy);
    const client = makeClient();

    const page = await client.dictPage('dealers', {
      updatedSince: '2026-11-28 10:00:00',
      cursorId: 12,
      pageSize: 100,
    });

    expect(page).toEqual(EXAMPLE_DEALERS_PAGE);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toBe(
      'https://itemcode.test/open/mall/dict/dealers?updatedSince=2026-11-28+10%3A00%3A00&cursorId=12&pageSize=100',
    );
    const headers = init.headers as Record<string, string>;
    expect(headers[ITEMCODE_SIGN_HEADERS.appId]).toBe('meiliclub-test');
    expect(headers[ITEMCODE_SIGN_HEADERS.timestamp]).toMatch(/^\d+$/);
    expect(headers[ITEMCODE_SIGN_HEADERS.nonce]).toBeTruthy();
    // GET 空 body 的签名可复算（签名即发送：body 为 undefined）
    expect(headers[ITEMCODE_SIGN_HEADERS.sign]).toBe(
      signRequest(
        'test-secret-000',
        'meiliclub-test',
        headers[ITEMCODE_SIGN_HEADERS.timestamp],
        headers[ITEMCODE_SIGN_HEADERS.nonce],
        '',
      ),
    );
    expect(init.body).toBeUndefined();
  });

  it('POST 请求：签名与 fetch body 用同一字符串（签名即发送）', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(200, EXAMPLE_CLAIM_RESULT));
    vi.stubGlobal('fetch', fetchSpy);
    const client = makeClient();

    const body = {
      code: 'LLF2026000100123456',
      claimRequestId: '9f1c2a34-5b6d-4e7f-8a90-1b2c3d4e5f60',
      memberRef: 'usr_1',
      phone: '13800000000',
    };
    const result = await client.codeClaim(body);

    expect(result).toEqual(EXAMPLE_CLAIM_RESULT);
    const [, init] = fetchSpy.mock.calls[0];
    const headers = init.headers as Record<string, string>;
    expect(init.body as string).toBe(JSON.stringify(body));
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers[ITEMCODE_SIGN_HEADERS.sign]).toBe(
      signRequest(
        'test-secret-000',
        'meiliclub-test',
        headers[ITEMCODE_SIGN_HEADERS.timestamp],
        headers[ITEMCODE_SIGN_HEADERS.nonce],
        JSON.stringify(body),
      ),
    );
  });

  it('GET 传输失败重试一次（两次 nonce 不同），成功返回', async () => {
    const fetchSpy = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(jsonResponse(200, EXAMPLE_DEALERS_PAGE));
    vi.stubGlobal('fetch', fetchSpy);

    const page = await makeClient().dictPage('dealers');

    expect(page).toEqual(EXAMPLE_DEALERS_PAGE);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const h1 = fetchSpy.mock.calls[0][1].headers as Record<string, string>;
    const h2 = fetchSpy.mock.calls[1][1].headers as Record<string, string>;
    expect(h1[ITEMCODE_SIGN_HEADERS.nonce]).not.toBe(h2[ITEMCODE_SIGN_HEADERS.nonce]);
  });

  it('GET 传输失败两次后抛 ItemcodeNetworkError', async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(makeClient().dictPage('dealers')).rejects.toBeInstanceOf(ItemcodeNetworkError);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('POST（claim）传输失败不自动重试', async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    vi.stubGlobal('fetch', fetchSpy);
    const client = makeClient();
    await expect(
      client.codeClaim({
        code: 'C',
        claimRequestId: 'req-12345678',
        memberRef: 'usr_1',
        phone: '138',
      }),
    ).rejects.toBeInstanceOf(ItemcodeNetworkError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('401 错误体映射为 ItemcodeAuthError（携带错误码）', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(401, { error: { code: 'SIGN_EXPIRED', message: '时间戳过期' } }),
      );
    vi.stubGlobal('fetch', fetchSpy);
    const err = await makeClient()
      .dictPage('dealers')
      .catch((e) => e);
    expect(err).toBeInstanceOf(ItemcodeAuthError);
    expect(err.code).toBe('SIGN_EXPIRED');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('409 冲突码映射为 ItemcodeConflictError', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(409, { error: { code: 'CLAIMED_BY_OTHER', message: '已被他人领取' } }),
        ),
    );
    const err = await makeClient()
      .codeClaim({ code: 'C', claimRequestId: 'req-12345678', memberRef: 'usr_1', phone: '138' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ItemcodeConflictError);
    expect(err.code).toBe('CLAIMED_BY_OTHER');
  });

  it('403 BRAND_MISMATCH 映射为 ItemcodeBrandMismatchError', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(403, { error: { code: 'BRAND_MISMATCH', message: '品牌不符' } }),
        ),
    );
    const err = await makeClient()
      .codeInspect({ code: 'C' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ItemcodeBrandMismatchError);
  });

  it('未登记的错误码归入 ItemcodeApiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(500, { error: { code: 'INTERNAL', message: '中台内部错误' } }),
        ),
    );
    const err = await makeClient()
      .dictPage('dealers')
      .catch((e) => e);
    expect(err).toBeInstanceOf(ItemcodeApiError);
    expect(err.status).toBe(500);
    expect(err.code).toBe('INTERNAL');
  });

  it('200 但响应不符合契约 → ItemcodeApiError 且不重试', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(200, { items: 'not-an-array' }));
    vi.stubGlobal('fetch', fetchSpy);
    const err = await makeClient()
      .dictPage('dealers')
      .catch((e) => e);
    expect(err).toBeInstanceOf(ItemcodeApiError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe('itemcode-client 字典游标遍历', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('按契约游标协议翻页，hasMore=false 结束', async () => {
    const page1 = { items: EXAMPLE_DEALERS_PAGE.items, hasMore: true };
    const page2 = { items: [EXAMPLE_DEALERS_PAGE.items[0]], hasMore: false };
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, page1))
      .mockResolvedValueOnce(jsonResponse(200, page2));
    vi.stubGlobal('fetch', fetchSpy);

    const pages = [];
    for await (const p of makeClient().iterateDictPages('dealers', {}, 2)) {
      pages.push(p);
    }

    expect(pages).toHaveLength(2);
    // 第二页请求应带上一页最后一行的游标
    const url2 = String(fetchSpy.mock.calls[1][0]);
    expect(url2).toContain('updatedSince=2026-11-28+10%3A00%3A00');
    expect(url2).toContain('cursorId=88');
  });
});
