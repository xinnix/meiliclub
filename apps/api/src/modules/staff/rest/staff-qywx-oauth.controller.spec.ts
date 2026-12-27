import { describe, expect, it, vi } from 'vitest';
import {
  STAFF_BIND_WECOM_IDENTITY_REASONS,
  type StaffBindWecomIdentityReason,
} from '@meiliclub/shared';
import {
  WecomApiError,
  WecomNotConfiguredError,
  WecomOAuthConsentRequiredError,
} from '../../wecom/services/wecom-api.service';
import {
  ItemcodeConfigError,
  ItemcodeNetworkError,
} from '../../itemcode/services/itemcode-client.service';
import { StaffQywxOAuthService } from '../services/staff-qywx-oauth.service';
import {
  BIND_WECOM_IDENTITY_REASON_MESSAGES,
  StaffQywxOAuthController,
  escapeHtml,
} from './staff-qywx-oauth.controller';

function makeRes() {
  const res: any = { statusCode: 200, headers: {} as Record<string, string>, body: '' };
  res.status = vi.fn((code: number) => {
    res.statusCode = code;
    return res;
  });
  res.setHeader = vi.fn((k: string, v: string) => {
    res.headers[k] = v;
  });
  res.send = vi.fn((body: string) => {
    res.body = body;
    return res;
  });
  res.redirect = vi.fn((code: number, url: string) => {
    res.statusCode = code;
    res.redirectUrl = url;
    return res;
  });
  return res;
}

function setup(
  opts: {
    config?: Record<string, string | undefined>;
    employee?: any;
    storeStaffs?: any[];
    getOAuthUser?: (...args: any[]) => Promise<any>;
    buildOAuthUrl?: (...args: any[]) => string;
    bindResult?: any;
    bindError?: Error;
    setIfAbsent?: any;
  } = {},
) {
  const config = opts.config ?? { STAFF_OAUTH_PUBLIC_URL: 'https://meiliclub.classmaster.cn' };
  const settings: any = { get: vi.fn((k: string) => config[k]) };
  const buildOAuthUrl = vi.fn(
    opts.buildOAuthUrl ??
      ((redirectUri: string, state: string) =>
        `https://open.weixin.qq.com/connect/oauth2/authorize?appid=corp-1&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=snsapi_privateinfo&state=${encodeURIComponent(state)}#wechat_redirect`),
  );
  const getOAuthUser = vi.fn(
    opts.getOAuthUser ??
      (async () => ({ userid: 'zhangxl', mobile: '13800000001', name: '张小丽' })),
  );
  const wecomApi: any = { buildOAuthUrl, getOAuthUser };
  const bindWecomIdentity = vi.fn(async () => {
    if (opts.bindError) throw opts.bindError;
    return opts.bindResult ?? { ok: true, personId: 9001, staffId: 12, matchedBy: 'expert_id' };
  });
  const monoClient: any = { bindWecomIdentity };
  const prisma: any = {
    employee: { findUnique: vi.fn(async () => opts.employee ?? null) },
    storeStaff: { findMany: vi.fn(async () => opts.storeStaffs ?? []) },
  };
  const redis: any = {
    isAvailable: () => Boolean(opts.setIfAbsent),
    setIfAbsent: opts.setIfAbsent ?? vi.fn(async () => true),
  };
  const oauthService = new StaffQywxOAuthService(prisma, redis);
  const controller = new StaffQywxOAuthController(settings, wecomApi, monoClient, oauthService);
  return {
    controller,
    oauthService,
    wecomApi,
    monoClient,
    bindWecomIdentity,
    buildOAuthUrl,
    getOAuthUser,
    prisma,
    settings,
  };
}

function makeReq(overrides: Record<string, any> = {}): any {
  return {
    protocol: 'http',
    headers: {},
    get: (name: string) => (name === 'host' ? 'localhost:3030' : undefined),
    ...overrides,
  };
}

describe('StaffQywxOAuthController GET /start', () => {
  it('生成签名 state 并 302 到企微授权页（redirect_uri 指向 meiliclub callback，scope=snsapi_privateinfo）', () => {
    const { controller, buildOAuthUrl } = setup();
    const res = makeRes();
    controller.start(makeReq(), res);
    expect(res.redirect).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(302);
    expect(res.redirectUrl).toContain('scope=snsapi_privateinfo');
    expect(res.redirectUrl).toContain(
      `redirect_uri=${encodeURIComponent('https://meiliclub.classmaster.cn/api/staff/qywx-oauth/callback')}`,
    );
    const [redirectUri, state] = buildOAuthUrl.mock.calls[0];
    expect(redirectUri).toBe('https://meiliclub.classmaster.cn/api/staff/qywx-oauth/callback');
    expect(typeof state).toBe('string');
    expect(res.redirectUrl).toContain(`state=${encodeURIComponent(state)}`);
  });

  it('STAFF_OAUTH_PUBLIC_URL 未配置时回退 PUBLIC_API_URL（去尾斜杠）', () => {
    const { controller, buildOAuthUrl } = setup({
      config: { PUBLIC_API_URL: 'https://api.example.com///' },
    });
    const res = makeRes();
    controller.start(makeReq(), res);
    expect(buildOAuthUrl.mock.calls[0][0]).toBe(
      'https://api.example.com/api/staff/qywx-oauth/callback',
    );
  });

  it('均未配置时从请求 Host 推导（尊重 X-Forwarded-Proto/Host）', () => {
    const { controller, buildOAuthUrl } = setup({ config: {} });
    const res = makeRes();
    controller.start(
      makeReq({
        headers: {
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'meiliclub.classmaster.cn, proxy',
        },
      }),
      res,
    );
    expect(buildOAuthUrl.mock.calls[0][0]).toBe(
      'https://meiliclub.classmaster.cn/api/staff/qywx-oauth/callback',
    );
  });

  it('企微未配置 → 503 HTML 失败页（不 302、不自动返回）', () => {
    const { controller } = setup({
      buildOAuthUrl: () => {
        throw new WecomNotConfiguredError();
      },
    });
    const res = makeRes();
    controller.start(makeReq(), res);
    expect(res.redirect).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(503);
    expect(res.headers['Content-Type']).toContain('text/html');
    expect(res.body).toContain('未配置');
    expect(res.body).not.toContain('setTimeout');
  });
});

describe('StaffQywxOAuthController GET /callback', () => {
  it('成功：验 state → 企微取 userid/mobile → 本地匹配 → mono 写回（含 matchedExpertId）→ 成功页自动返回', async () => {
    const { controller, oauthService, bindWecomIdentity } = setup({
      employee: { id: 'emp-1', phone: '13800000001' },
      storeStaffs: [{ externalId: 301 }],
    });
    const state = oauthService.createState();
    const res = makeRes();
    await controller.callback('qywx_code_1', state, res);

    expect(res.statusCode).toBe(200);
    expect(res.headers['Content-Type']).toContain('text/html');
    expect(res.body).toContain('授权成功，正在返回员工端登录…');
    expect(res.body).toContain('https://res.wx.qq.com/open/js/jweixin-1.6.0.js');
    expect(res.body).toContain('wx.miniProgram.navigateBack');
    expect(res.body).toContain('返回员工端');
    expect(res.body).toContain('setTimeout(goBack');
    expect(bindWecomIdentity).toHaveBeenCalledWith({
      wecomUserId: 'zhangxl',
      mobile: '13800000001',
      matchedExpertId: 301,
    });
  });

  it('无 matchedExpertId 时请求体不带该字段', async () => {
    const { controller, oauthService, bindWecomIdentity } = setup({ storeStaffs: [] });
    const res = makeRes();
    await controller.callback('code', oauthService.createState(), res);
    expect(bindWecomIdentity).toHaveBeenCalledWith({
      wecomUserId: 'zhangxl',
      mobile: '13800000001',
    });
  });

  it('state 过期 → 400 失败页，不调企微/mono', async () => {
    const { controller, oauthService, getOAuthUser, bindWecomIdentity } = setup();
    const expired = oauthService.createState(Date.now() - 3600_000);
    const res = makeRes();
    await controller.callback('code', expired, res);
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('授权链接已过期');
    expect(getOAuthUser).not.toHaveBeenCalled();
    expect(bindWecomIdentity).not.toHaveBeenCalled();
    expect(res.body).not.toContain('setTimeout');
  });

  it('state 篡改 → 400 失败页，不调企微', async () => {
    const { controller, oauthService, getOAuthUser } = setup();
    const state = oauthService.createState();
    const tampered = `${state.slice(0, -2)}xx`;
    const res = makeRes();
    await controller.callback('code', tampered, res);
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('授权链接无效');
    expect(getOAuthUser).not.toHaveBeenCalled();
  });

  it('state 重放（同一 state 二次回调）→ 第二次失败，不再调企微/mono', async () => {
    const { controller, oauthService, getOAuthUser, bindWecomIdentity } = setup();
    const state = oauthService.createState();
    const res1 = makeRes();
    await controller.callback('code', state, res1);
    expect(res1.body).toContain('授权成功');
    expect(getOAuthUser).toHaveBeenCalledTimes(1);

    const res2 = makeRes();
    await controller.callback('code', state, res2);
    expect(res2.statusCode).toBe(400);
    expect(res2.body).toContain('授权链接已使用');
    expect(getOAuthUser).toHaveBeenCalledTimes(1);
    expect(bindWecomIdentity).toHaveBeenCalledTimes(1);
  });

  it('缺 state / 缺 code → 400 失败页', async () => {
    const { controller, oauthService, getOAuthUser } = setup();
    const res1 = makeRes();
    await controller.callback('code', undefined, res1);
    expect(res1.statusCode).toBe(400);

    const res2 = makeRes();
    await controller.callback('', oauthService.createState(), res2);
    expect(res2.statusCode).toBe(400);
    expect(res2.body).toContain('缺少授权参数');
    expect(getOAuthUser).not.toHaveBeenCalled();
  });

  it.each(STAFF_BIND_WECOM_IDENTITY_REASONS)(
    'mono 返回 ok=false reason=%s → 200 中文原因页，不自动返回',
    async (reason) => {
      const { controller, oauthService, bindWecomIdentity } = setup({
        bindResult: { ok: false, reason },
      });
      const res = makeRes();
      await controller.callback('code', oauthService.createState(), res);
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain(
        BIND_WECOM_IDENTITY_REASON_MESSAGES[reason as StaffBindWecomIdentityReason],
      );
      expect(res.body).toContain('返回员工端');
      expect(res.body).not.toContain('setTimeout');
      expect(bindWecomIdentity).toHaveBeenCalledTimes(1);
    },
  );

  it('mono reason 文案表覆盖契约全部枚举', () => {
    expect(Object.keys(BIND_WECOM_IDENTITY_REASON_MESSAGES).sort()).toEqual(
      [...STAFF_BIND_WECOM_IDENTITY_REASONS].sort(),
    );
  });

  it('企微错误：未同意敏感信息授权 / API errcode / 未配置 / 未知异常 → 失败页且不调 mono', async () => {
    const cases: Array<{ err: Error; expectText: string }> = [
      { err: new WecomOAuthConsentRequiredError(), expectText: '未获得手机号授权' },
      { err: new WecomApiError(40029, 'invalid code'), expectText: '授权 code 无效或已使用' },
      { err: new WecomApiError(99999, 'boom'), expectText: 'errcode: 99999' },
      { err: new WecomNotConfiguredError(), expectText: '企业微信授权未配置' },
      { err: new Error('weird'), expectText: '企业微信授权失败' },
    ];
    for (const c of cases) {
      const { controller, oauthService, bindWecomIdentity } = setup({
        getOAuthUser: async () => {
          throw c.err;
        },
      });
      const res = makeRes();
      await controller.callback('code', oauthService.createState(), res);
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain(c.expectText);
      expect(res.body).not.toContain('setTimeout');
      expect(bindWecomIdentity).not.toHaveBeenCalled();
    }
  });

  it('本地无有效手机号 → 失败页且不调 mono', async () => {
    const { controller, oauthService, bindWecomIdentity } = setup({
      employee: null,
      getOAuthUser: async () => ({ userid: 'zhangxl' }),
    });
    const res = makeRes();
    await controller.callback('code', oauthService.createState(), res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('未获取到有效手机号');
    expect(bindWecomIdentity).not.toHaveBeenCalled();
  });

  it('mono 客户端异常（网络/未配置）→ 渲染失败页，不抛未处理异常', async () => {
    for (const err of [
      new ItemcodeNetworkError('timeout'),
      new ItemcodeConfigError('未启用'),
      new Error('unexpected'),
    ]) {
      const { controller, oauthService } = setup({ bindError: err });
      const res = makeRes();
      await controller.callback('code', oauthService.createState(), res);
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('授权未完成');
      expect(res.body).toContain('返回员工端');
      expect(res.body).not.toContain('setTimeout');
    }
  });

  it('Redis 可用时 state nonce 走 setIfAbsent；返回 false 视为重放', async () => {
    const setIfAbsent = vi.fn(async () => false);
    const { controller, oauthService, getOAuthUser } = setup({ setIfAbsent });
    const res = makeRes();
    await controller.callback('code', oauthService.createState(), res);
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('授权链接已使用');
    expect(setIfAbsent).toHaveBeenCalledTimes(1);
    expect(getOAuthUser).not.toHaveBeenCalled();
  });
});

describe('escapeHtml（HTML 服务端渲染 XSS 防护）', () => {
  it('转义 HTML 特殊字符', () => {
    expect(escapeHtml(`<script>alert("x")&'</script>`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&amp;&#39;&lt;/script&gt;',
    );
  });

  it('失败页文案经过转义（无未转义标签）', async () => {
    const { controller, oauthService } = setup({
      bindResult: { ok: false, reason: 'CONFLICT' },
    });
    const res = makeRes();
    await controller.callback('code', oauthService.createState(), res);
    expect(res.body).not.toContain('<script>alert');
  });
});
