import { afterEach, describe, expect, it, vi } from 'vitest';
import { WechatService } from './wechat.service';

function buildService() {
  const settings = {
    get: vi.fn((key: string) =>
      key === 'WX_APP_ID' ? 'wxapp123' : key === 'WX_APP_SECRET' ? 'secret1' : '',
    ),
  };
  return new WechatService(settings as any);
}

/** mock 微信 fetch：token 端点恒返回成功，subscribe/send 端点按用例给定响应 */
function stubWechatFetch(sendResponse: () => { json: () => Promise<any> }) {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    if (String(url).includes('/cgi-bin/token')) {
      return { json: async () => ({ access_token: 'at1', expires_in: 7200 }) };
    }
    return sendResponse();
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WechatService.sendSubscribeMessage 降级契约（errcode≠0 返回失败不抛错，二期 item 43）', () => {
  const DATA = { thing1: { value: '新人礼券' }, time2: { value: '2027-01-09' } };

  it('errcode=0 → ok=true，请求带 access_token 与 touser/template_id/data/page', async () => {
    const fetchMock = stubWechatFetch(() => ({ json: async () => ({ errcode: 0 }) }));
    const svc = buildService();
    const out = await svc.sendSubscribeMessage('oX1', 'tmpl1', DATA, 'pages/coupons/index');
    expect(out).toEqual({ ok: true });
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes('subscribe/send'));
    expect(String(call?.[0])).toContain('access_token=at1');
    expect(JSON.parse((call?.[1] as any).body)).toEqual({
      touser: 'oX1',
      template_id: 'tmpl1',
      data: DATA,
      page: 'pages/coupons/index',
    });
  });

  it('43101 用户未授权/授权耗尽 → ok=false 不抛错（调用方降级留 PENDING）', async () => {
    stubWechatFetch(() => ({ json: async () => ({ errcode: 43101, errmsg: 'user refused' }) }));
    const svc = buildService();
    const out = await svc.sendSubscribeMessage('oX1', 'tmpl1', DATA);
    expect(out).toEqual({ ok: false, errcode: 43101, errmsg: 'user refused' });
  });

  it('47003 模板参数不匹配 → ok=false 不抛错', async () => {
    stubWechatFetch(() => ({ json: async () => ({ errcode: 47003, errmsg: 'param invalid' }) }));
    const svc = buildService();
    const out = await svc.sendSubscribeMessage('oX1', 'tmpl1', DATA);
    expect(out).toEqual({ ok: false, errcode: 47003, errmsg: 'param invalid' });
  });

  it('其他 errcode（如模板 id 无效）→ 同样 ok=false 不抛错', async () => {
    stubWechatFetch(() => ({
      json: async () => ({ errcode: 40037, errmsg: 'invalid template id' }),
    }));
    const svc = buildService();
    const out = await svc.sendSubscribeMessage('oX1', 'tmpl1', DATA);
    expect(out).toEqual({ ok: false, errcode: 40037, errmsg: 'invalid template id' });
  });

  it('page 缺省 → 请求体不带 page 字段', async () => {
    const fetchMock = stubWechatFetch(() => ({ json: async () => ({ errcode: 0 }) }));
    const svc = buildService();
    await svc.sendSubscribeMessage('oX1', 'tmpl1', DATA);
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes('subscribe/send'));
    const body = JSON.parse((call?.[1] as any).body);
    expect(body.page).toBeUndefined();
  });

  it('网络异常 → 向上抛（调用方 try/catch 降级）', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const svc = buildService();
    await expect(svc.sendSubscribeMessage('oX1', 'tmpl1', DATA)).rejects.toThrow('network down');
  });
});
