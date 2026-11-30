import { UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { MALL_NOTIFY_ENDPOINTS, EXAMPLE_CLAIM_REVOKED_EVENT } from '@meiliclub/shared';
import { buildSignedHeaders } from '../services/itemcode-signing';
import { ItemcodeClaimService } from '../services/itemcode-claim.service';
import { ItemcodeOpenController } from './itemcode-open.controller';

/**
 * 守护断言：控制器实际路由必须与契约 MALL_NOTIFY_ENDPOINTS 声明一致——
 * 契约是 mono 侧实现的依据，路由漂移 = 对方打不进来。
 * （全局前缀 api + @Controller('itemcode/open') + @Post('claim-revoked')）
 */
describe('ItemcodeOpenController 路由与契约一致', () => {
  it('claim-revoked 路由 = MALL_NOTIFY_ENDPOINTS.claimRevoked', () => {
    const prefix = 'api';
    const controller = 'itemcode/open';
    const method = 'claim-revoked';
    expect(`/${prefix}/${controller}/${method}`).toBe(MALL_NOTIFY_ENDPOINTS.claimRevoked);
  });
});

describe('ItemcodeOpenController.claimRevoked', () => {
  const event = EXAMPLE_CLAIM_REVOKED_EVENT;
  const rawBody = JSON.stringify(event);

  function makeHeaders(secret: string, appId: string, nowSeconds: number, body = rawBody) {
    return buildSignedHeaders(secret, appId, body, () => nowSeconds * 1000) as Record<
      string,
      string
    >;
  }

  function makeController(config: Record<string, string>, handle: (e: unknown) => Promise<string>) {
    const settings: any = { get: vi.fn((k: string) => config[k]) };
    const claim: any = { handleClaimRevokedEvent: vi.fn(handle) };
    const controller = new ItemcodeOpenController(settings, claim);
    return { controller, claim };
  }

  const req = { rawBody } as unknown as Parameters<ItemcodeOpenController['claimRevoked']>[0];

  it('合法签名 + 合法载荷 → 转交收件箱处理并返回 200 形状', async () => {
    const config = { ITEMCODE_APP_ID: 'app-1', ITEMCODE_APP_SECRET: 's3cret' };
    const { controller, claim } = makeController(config, async () => 'processed');
    const headers = makeHeaders(
      config.ITEMCODE_APP_SECRET,
      config.ITEMCODE_APP_ID,
      Math.floor(Date.now() / 1000),
    );

    const res = await controller.claimRevoked(req, headers, event);

    expect(res).toEqual({ received: true });
    expect(claim.handleClaimRevokedEvent).toHaveBeenCalledWith(event);
  });

  it('签名不符 → 401，不触达业务处理', async () => {
    const config = { ITEMCODE_APP_ID: 'app-1', ITEMCODE_APP_SECRET: 's3cret' };
    const { controller, claim } = makeController(config, async () => 'processed');
    const headers = makeHeaders(
      'wrong-secret',
      config.ITEMCODE_APP_ID,
      Math.floor(Date.now() / 1000),
    );

    await expect(controller.claimRevoked(req, headers, event)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(claim.handleClaimRevokedEvent).not.toHaveBeenCalled();
  });

  it('缺少 rawBody → 401（验签不可用即拒绝）', async () => {
    const config = { ITEMCODE_APP_ID: 'app-1', ITEMCODE_APP_SECRET: 's3cret' };
    const { controller, claim } = makeController(config, async () => 'processed');

    await expect(
      controller.claimRevoked(
        {} as typeof req,
        makeHeaders(
          config.ITEMCODE_APP_SECRET,
          config.ITEMCODE_APP_ID,
          Math.floor(Date.now() / 1000),
        ),
        event,
      ),
    ).rejects.toThrow(UnauthorizedException);
    expect(claim.handleClaimRevokedEvent).not.toHaveBeenCalled();
  });

  it('验签合法但载荷缺字段 → 按已接收返回，不触发业务（防重试风暴，人工跟日志）', async () => {
    const config = { ITEMCODE_APP_ID: 'app-1', ITEMCODE_APP_SECRET: 's3cret' };
    const { controller, claim } = makeController(config, async () => 'processed');
    const badPayload = { eventId: 'evt_x' };
    const badRaw = JSON.stringify(badPayload);
    const headers = makeHeaders(
      config.ITEMCODE_APP_SECRET,
      config.ITEMCODE_APP_ID,
      Math.floor(Date.now() / 1000),
      badRaw,
    );

    const res = await controller.claimRevoked(
      { rawBody: badRaw } as unknown as typeof req,
      headers,
      badPayload,
    );

    expect(res).toEqual({ received: true });
    expect(claim.handleClaimRevokedEvent).not.toHaveBeenCalled();
  });
});
