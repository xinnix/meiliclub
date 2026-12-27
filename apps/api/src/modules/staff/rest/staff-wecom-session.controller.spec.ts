import {
  BadGatewayException,
  BadRequestException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  EXAMPLE_STAFF_WECOM_SESSION_REQUEST,
  STAFF_WECOM_SESSION_ENDPOINT,
} from '@meiliclub/shared';
import { buildSignedHeaders } from '../../itemcode/services/itemcode-signing';
import { WecomApiError, WecomNotConfiguredError } from '../../wecom/services/wecom-api.service';
import { StaffWecomSessionController } from './staff-wecom-session.controller';

/**
 * 守护断言（itemcode-events 先例）：实际路由必须与契约 STAFF_WECOM_SESSION_ENDPOINT 一致。
 * 验签复用 itemcode-signing.ts，不新造验签。
 */
describe('StaffWecomSessionController 路由与契约一致', () => {
  it('POST /api/open/staff/wecom-session', () => {
    expect('/api/open/staff/wecom-session').toBe(STAFF_WECOM_SESSION_ENDPOINT);
  });
});

describe('StaffWecomSessionController.exchange', () => {
  const CONFIG = { ITEMCODE_APP_ID: 'app-1', ITEMCODE_APP_SECRET: 's3cret' };

  function setup(
    wecomResult: any = { userid: 'zhangxl' },
    memberMobile: (() => Promise<string | null>) | string | null = null,
  ) {
    const settings: any = { get: vi.fn((k: string) => CONFIG[k as keyof typeof CONFIG]) };
    const getMemberMobile = vi.fn(async () => {
      if (typeof memberMobile === 'function') return memberMobile();
      return memberMobile;
    });
    const wecomApi: any = {
      jscode2session: vi.fn(async () =>
        wecomResult instanceof Error ? Promise.reject(wecomResult) : wecomResult,
      ),
      getMemberMobile,
    };
    return {
      prisma: { systemSetting: { upsert: vi.fn(async () => ({})) } } as any,
      controller: new StaffWecomSessionController(settings, wecomApi, {
        systemSetting: { upsert: vi.fn(async () => ({})) },
      } as any),
      wecomApi,
      getMemberMobile,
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

  const validBody = EXAMPLE_STAFF_WECOM_SESSION_REQUEST;

  it('合法签名 + 合法载荷 → 调 jscode2session，返回 200 { userid }', async () => {
    const { controller, wecomApi, getMemberMobile } = setup({ userid: 'zhangxl' });
    const { req, headers } = signed(validBody);
    const res = await controller.exchange(req, headers, validBody);
    expect(res).toEqual({ userid: 'zhangxl' });
    expect(wecomApi.jscode2session).toHaveBeenCalledWith(validBody.code);
    expect(getMemberMobile).toHaveBeenCalledWith('zhangxl');
  });

  it('读出成员手机号并规范化 → 响应带可选 mobile', async () => {
    const { controller } = setup({ userid: 'zhangxl' }, ' +86 138-0000-0001 ');
    const { req, headers } = signed(validBody);
    const res = await controller.exchange(req, headers, validBody);
    expect(res).toEqual({ userid: 'zhangxl', mobile: '13800000001' });
  });

  it('getMember 抛错（无权限/上游异常）→ 仍 200 且省略 mobile', async () => {
    const { controller } = setup({ userid: 'zhangxl' }, () =>
      Promise.reject(new Error('企业微信 API 错误: no privilege (errcode: 60011)')),
    );
    const { req, headers } = signed(validBody);
    const res = await controller.exchange(req, headers, validBody);
    expect(res).toEqual({ userid: 'zhangxl' });
    expect(res).not.toHaveProperty('mobile');
  });

  it('成员 mobile 为空/缺失 → 200 且省略 mobile', async () => {
    for (const raw of [null, '', '   ']) {
      const { controller } = setup({ userid: 'zhangxl' }, raw);
      const { req, headers } = signed(validBody);
      const res = await controller.exchange(req, headers, validBody);
      expect(res).toEqual({ userid: 'zhangxl' });
    }
  });

  it('成员 mobile 格式非法 → 200 且省略 mobile', async () => {
    for (const raw of ['12345', '23800000001', 'abc']) {
      const { controller } = setup({ userid: 'zhangxl' }, raw);
      const { req, headers } = signed(validBody);
      const res = await controller.exchange(req, headers, validBody);
      expect(res).toEqual({ userid: 'zhangxl' });
    }
  });

  it('签名不符 → 401，不触达企微', async () => {
    const { controller, wecomApi } = setup();
    const { req, headers } = signed(validBody, 'wrong-secret');
    await expect(controller.exchange(req, headers, validBody)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(wecomApi.jscode2session).not.toHaveBeenCalled();
  });

  it('缺 rawBody → 401', async () => {
    const { controller, wecomApi } = setup();
    const { headers } = signed(validBody);
    await expect(controller.exchange({} as any, headers, validBody)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(wecomApi.jscode2session).not.toHaveBeenCalled();
  });

  it('未配置入站凭据 → 401', async () => {
    const settings: any = { get: vi.fn(() => undefined) };
    const wecomApi: any = { jscode2session: vi.fn() };
    const controller = new StaffWecomSessionController(settings, wecomApi, {
      systemSetting: { upsert: vi.fn(async () => ({})) },
    } as any);
    const { req, headers } = signed(validBody);
    await expect(controller.exchange(req, headers, validBody)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(wecomApi.jscode2session).not.toHaveBeenCalled();
  });

  it('验签合法但载荷缺 code → 400，不触达企微', async () => {
    const { controller, wecomApi } = setup();
    const bad = {};
    const { req, headers } = signed(bad);
    await expect(controller.exchange(req, headers, bad)).rejects.toThrow(BadRequestException);
    expect(wecomApi.jscode2session).not.toHaveBeenCalled();
  });

  it('企微业务错误（invalid code 40029）→ 400，响应带 errcode', async () => {
    const { controller } = setup(new WecomApiError(40029, 'invalid code'));
    const { req, headers } = signed(validBody);
    const err = await controller.exchange(req, headers, validBody).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    const body = err.getResponse() as any;
    expect(body.errcode).toBe(40029);
    expect(body.message).toContain('invalid code');
  });

  it('企微未配置 → 503', async () => {
    const { controller } = setup(new WecomNotConfiguredError());
    const { req, headers } = signed(validBody);
    await expect(controller.exchange(req, headers, validBody)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('上游网络/异常 → 502', async () => {
    const { controller } = setup(new Error('fetch failed'));
    const { req, headers } = signed(validBody);
    await expect(controller.exchange(req, headers, validBody)).rejects.toThrow(BadGatewayException);
  });
});
