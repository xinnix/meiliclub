import {
  BadGatewayException,
  BadRequestException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  EXAMPLE_STAFF_WECOM_OAUTH_URL_REQUEST,
  EXAMPLE_STAFF_WECOM_OAUTH_USER_REQUEST,
  STAFF_WECOM_OAUTH_URL_ENDPOINT,
  STAFF_WECOM_OAUTH_USER_ENDPOINT,
  StaffWecomOAuthUrlResponseSchema,
  StaffWecomOAuthUserResponseSchema,
} from '@meiliclub/shared';
import { buildSignedHeaders } from '../../itemcode/services/itemcode-signing';
import {
  WecomApiError,
  WecomNotConfiguredError,
  WecomOAuthConsentRequiredError,
} from '../../wecom/services/wecom-api.service';
import { StaffWecomOAuthController } from './staff-wecom-oauth.controller';

/**
 * 守护断言：实际路由必须与契约端点常量一致（同 staff-wecom-session 先例）。
 * 验签复用 itemcode-signing.ts，不新造验签。
 */
describe('StaffWecomOAuthController 路由与契约一致', () => {
  it('POST /api/open/staff/wecom-oauth-url', () => {
    expect('/api/open/staff/wecom-oauth-url').toBe(STAFF_WECOM_OAUTH_URL_ENDPOINT);
  });

  it('POST /api/open/staff/wecom-oauth-user', () => {
    expect('/api/open/staff/wecom-oauth-user').toBe(STAFF_WECOM_OAUTH_USER_ENDPOINT);
  });
});

describe('StaffWecomOAuthController', () => {
  const CONFIG = { ITEMCODE_APP_ID: 'app-1', ITEMCODE_APP_SECRET: 's3cret' };

  function setup(
    overrides: {
      buildOAuthUrl?: (...args: any[]) => string;
      getOAuthUser?: (code: string) => Promise<any>;
      settings?: Record<string, string | undefined>;
    } = {},
  ) {
    const config = overrides.settings ?? CONFIG;
    const settings: any = { get: vi.fn((k: string) => config[k]) };
    const buildOAuthUrl = vi.fn(
      overrides.buildOAuthUrl ??
        ((redirectUri: string, state: string) =>
          `https://open.weixin.qq.com/connect/oauth2/authorize?appid=corp-1&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=snsapi_privateinfo&state=${encodeURIComponent(state)}#wechat_redirect`),
    );
    const getOAuthUser = vi.fn(
      overrides.getOAuthUser ??
        (async () => ({ userid: 'zhangxl', mobile: '13800000001', name: '张小丽' })),
    );
    const wecomApi: any = { buildOAuthUrl, getOAuthUser };
    return {
      controller: new StaffWecomOAuthController(settings, wecomApi),
      wecomApi,
      buildOAuthUrl,
      getOAuthUser,
    };
  }

  function signed(body: unknown, secret = CONFIG.ITEMCODE_APP_SECRET) {
    const rawBody = JSON.stringify(body);
    const headers = buildSignedHeaders(secret, CONFIG.ITEMCODE_APP_ID, rawBody) as Record<
      string,
      string
    >;
    const req = { rawBody } as any;
    return { req, headers, rawBody };
  }

  describe('POST /wecom-oauth-url', () => {
    const validBody = EXAMPLE_STAFF_WECOM_OAUTH_URL_REQUEST;

    it('合法签名 + 合法载荷 → 200 { url }', async () => {
      const { controller, buildOAuthUrl } = setup();
      const { req, headers } = signed(validBody);
      const res = await controller.oauthUrl(req, headers, validBody);
      expect(StaffWecomOAuthUrlResponseSchema.parse(res)).toEqual(res);
      expect(res.url).toContain('scope=snsapi_privateinfo');
      expect(res.url).toContain(`state=${encodeURIComponent(validBody.state)}`);
      expect(buildOAuthUrl).toHaveBeenCalledWith(validBody.redirectUri, validBody.state);
    });

    it('签名不符 → 401，不触达企微', async () => {
      const { controller, buildOAuthUrl } = setup();
      const { req, headers } = signed(validBody, 'wrong-secret');
      await expect(controller.oauthUrl(req, headers, validBody)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(buildOAuthUrl).not.toHaveBeenCalled();
    });

    it('缺 rawBody → 401', async () => {
      const { controller, buildOAuthUrl } = setup();
      const { headers } = signed(validBody);
      await expect(controller.oauthUrl({} as any, headers, validBody)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(buildOAuthUrl).not.toHaveBeenCalled();
    });

    it('未配置入站凭据 → 401', async () => {
      const { controller, buildOAuthUrl } = setup({ settings: {} });
      const { req, headers } = signed(validBody);
      await expect(controller.oauthUrl(req, headers, validBody)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(buildOAuthUrl).not.toHaveBeenCalled();
    });

    it('redirectUri 非 http/https 或 state 为空 → 400，不触达企微', async () => {
      const { controller, buildOAuthUrl } = setup();
      const invalidBodies = [
        { redirectUri: 'ftp://example.com/cb', state: 's1' },
        { redirectUri: 'not-a-url', state: 's1' },
        { redirectUri: validBody.redirectUri, state: '' },
        { redirectUri: validBody.redirectUri },
      ];
      for (const bad of invalidBodies) {
        const { req, headers } = signed(bad);
        await expect(controller.oauthUrl(req, headers, bad)).rejects.toThrow(BadRequestException);
      }
      expect(buildOAuthUrl).not.toHaveBeenCalled();
    });

    it('企微凭据未配置 → 503 WECOM_NOT_CONFIGURED', async () => {
      const { controller } = setup({
        buildOAuthUrl: () => {
          throw new WecomNotConfiguredError();
        },
      });
      const { req, headers } = signed(validBody);
      const err = await controller.oauthUrl(req, headers, validBody).catch((e) => e);
      expect(err).toBeInstanceOf(ServiceUnavailableException);
      expect((err.getResponse() as any).code).toBe('WECOM_NOT_CONFIGURED');
    });

    it('意外异常 → 502 WECOM_UPSTREAM_ERROR', async () => {
      const { controller } = setup({
        buildOAuthUrl: () => {
          throw new Error('boom');
        },
      });
      const { req, headers } = signed(validBody);
      await expect(controller.oauthUrl(req, headers, validBody)).rejects.toThrow(
        BadGatewayException,
      );
    });
  });

  describe('POST /wecom-oauth-user', () => {
    const validBody = EXAMPLE_STAFF_WECOM_OAUTH_USER_REQUEST;

    it('合法签名 + 合法载荷 → 调 getOAuthUser，返回 200 { userid, mobile, name }', async () => {
      const { controller, getOAuthUser } = setup();
      const { req, headers } = signed(validBody);
      const res = await controller.oauthUser(req, headers, validBody);
      expect(StaffWecomOAuthUserResponseSchema.parse(res)).toEqual(res);
      expect(res).toEqual({ userid: 'zhangxl', mobile: '13800000001', name: '张小丽' });
      expect(getOAuthUser).toHaveBeenCalledWith(validBody.code);
    });

    it('仅返回 userid（mobile/name 省略）→ 200', async () => {
      const { controller } = setup({ getOAuthUser: async () => ({ userid: 'zhangxl' }) });
      const { req, headers } = signed(validBody);
      const res = await controller.oauthUser(req, headers, validBody);
      expect(res).toEqual({ userid: 'zhangxl' });
      expect(res).not.toHaveProperty('mobile');
      expect(res).not.toHaveProperty('name');
    });

    it('签名不符 → 401，不触达企微', async () => {
      const { controller, getOAuthUser } = setup();
      const { req, headers } = signed(validBody, 'wrong-secret');
      await expect(controller.oauthUser(req, headers, validBody)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(getOAuthUser).not.toHaveBeenCalled();
    });

    it('缺 rawBody → 401', async () => {
      const { controller, getOAuthUser } = setup();
      const { headers } = signed(validBody);
      await expect(controller.oauthUser({} as any, headers, validBody)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(getOAuthUser).not.toHaveBeenCalled();
    });

    it('未配置入站凭据 → 401', async () => {
      const { controller, getOAuthUser } = setup({ settings: {} });
      const { req, headers } = signed(validBody);
      await expect(controller.oauthUser(req, headers, validBody)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(getOAuthUser).not.toHaveBeenCalled();
    });

    it('载荷缺 code/空 code → 400，不触达企微', async () => {
      const { controller, getOAuthUser } = setup();
      for (const bad of [{}, { code: '' }]) {
        const { req, headers } = signed(bad);
        await expect(controller.oauthUser(req, headers, bad)).rejects.toThrow(BadRequestException);
      }
      expect(getOAuthUser).not.toHaveBeenCalled();
    });

    it('未同意敏感信息授权（无 user_ticket）→ 400 WECOM_OAUTH_CONSENT_REQUIRED', async () => {
      const { controller } = setup({
        getOAuthUser: async () => {
          throw new WecomOAuthConsentRequiredError();
        },
      });
      const { req, headers } = signed(validBody);
      const err = await controller.oauthUser(req, headers, validBody).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      const body = err.getResponse() as any;
      expect(body.code).toBe('WECOM_OAUTH_CONSENT_REQUIRED');
      expect(body.message).toContain('敏感信息授权');
    });

    it('企微业务错误（40029 code 无效）→ 400 可读提示，不回显 code/ticket', async () => {
      const { controller } = setup({
        getOAuthUser: async () => {
          throw new WecomApiError(40029, 'invalid code');
        },
      });
      const { req, headers } = signed(validBody);
      const err = await controller.oauthUser(req, headers, validBody).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      const body = err.getResponse() as any;
      expect(body.code).toBe('WECOM_OAUTH_FAILED');
      expect(body.errcode).toBe(40029);
      expect(body.message).toContain('code 无效或已使用');
      expect(JSON.stringify(body)).not.toContain(validBody.code);
    });

    it('企微业务错误（权限不足 48001/60011）→ 400 可读提示', async () => {
      for (const [errcode, keyword] of [
        [48001, '权限不足'],
        [60011, '无权限'],
      ] as const) {
        const { controller } = setup({
          getOAuthUser: async () => {
            throw new WecomApiError(errcode, 'no privilege');
          },
        });
        const { req, headers } = signed(validBody);
        const err = await controller.oauthUser(req, headers, validBody).catch((e) => e);
        expect(err).toBeInstanceOf(BadRequestException);
        const body = err.getResponse() as any;
        expect(body.errcode).toBe(errcode);
        expect(body.message).toContain(keyword);
      }
    });

    it('未映射 errcode → 400 兜底可读提示（带 errcode）', async () => {
      const { controller } = setup({
        getOAuthUser: async () => {
          throw new WecomApiError(12345, 'unexpected');
        },
      });
      const { req, headers } = signed(validBody);
      const err = await controller.oauthUser(req, headers, validBody).catch((e) => e);
      const body = err.getResponse() as any;
      expect(body.errcode).toBe(12345);
      expect(body.message).toContain('12345');
    });

    it('企微未配置 → 503 WECOM_NOT_CONFIGURED', async () => {
      const { controller } = setup({
        getOAuthUser: async () => {
          throw new WecomNotConfiguredError();
        },
      });
      const { req, headers } = signed(validBody);
      const err = await controller.oauthUser(req, headers, validBody).catch((e) => e);
      expect(err).toBeInstanceOf(ServiceUnavailableException);
      expect((err.getResponse() as any).code).toBe('WECOM_NOT_CONFIGURED');
    });

    it('上游网络/异常 → 502 WECOM_UPSTREAM_ERROR', async () => {
      const { controller } = setup({
        getOAuthUser: async () => {
          throw new Error('fetch failed');
        },
      });
      const { req, headers } = signed(validBody);
      const err = await controller.oauthUser(req, headers, validBody).catch((e) => e);
      expect(err).toBeInstanceOf(BadGatewayException);
      const body = err.getResponse() as any;
      expect(body.code).toBe('WECOM_UPSTREAM_ERROR');
      expect(JSON.stringify(body)).not.toContain('fetch failed');
    });
  });
});
