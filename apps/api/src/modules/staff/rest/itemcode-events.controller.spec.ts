import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  MALL_NOTIFY_ENDPOINTS,
  OUTBOX_EVENT_TYPES,
  ITEMCODE_EVENT_PAYLOAD_EXAMPLES,
} from '@meiliclub/shared';
import { buildSignedHeaders } from '../../itemcode/services/itemcode-signing';
import { ItemcodeEventsController } from './itemcode-events.controller';

/**
 * 守护断言（claim-revoked 先例）：实际路由必须与契约 MALL_NOTIFY_ENDPOINTS.itemcodeEvents 一致。
 * 验签复用 itemcode-signing.ts，不新造验签（陷阱 4）。
 */
describe('ItemcodeEventsController 路由与契约一致', () => {
  it('POST /api/open/itemcode/events', () => {
    expect('/api/open/itemcode/events').toBe(MALL_NOTIFY_ENDPOINTS.itemcodeEvents);
  });
});

describe('ItemcodeEventsController.events', () => {
  const CONFIG = { ITEMCODE_APP_ID: 'app-1', ITEMCODE_APP_SECRET: 's3cret' };

  function setup() {
    const settings: any = { get: vi.fn((k: string) => CONFIG[k as keyof typeof CONFIG]) };
    const inbox: any = {
      receive: vi.fn(async () => ({ status: 'processed', outcome: 'CREATE' })),
    };
    return { controller: new ItemcodeEventsController(settings, inbox), inbox };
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

  const validBody = {
    eventId: 'evt_d3_001',
    type: OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
    // M3-P0：夹具换真——mono 真实载荷形状
    payload: ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED],
  };

  it('合法签名 + 合法载荷 → 转交收件箱并返回 200 {received:true}', async () => {
    const { controller, inbox } = setup();
    const { req, headers } = signed(validBody);
    const res = await controller.events(req, headers, validBody);
    expect(res).toEqual({ received: true, outcome: 'CREATE' });
    expect(inbox.receive).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'evt_d3_001' }));
  });

  it('签名不符 → 401，不触达业务处理', async () => {
    const { controller, inbox } = setup();
    const { req, headers } = signed(validBody, 'wrong-secret');
    await expect(controller.events(req, headers, validBody)).rejects.toThrow(UnauthorizedException);
    expect(inbox.receive).not.toHaveBeenCalled();
  });

  it('缺 rawBody → 401（验签不可用即拒绝）', async () => {
    const { controller, inbox } = setup();
    const { headers } = signed(validBody);
    await expect(controller.events({} as any, headers, validBody)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(inbox.receive).not.toHaveBeenCalled();
  });

  it('未配置凭据 → 401', async () => {
    const settings: any = { get: vi.fn(() => undefined) };
    const controller = new ItemcodeEventsController(settings, { receive: vi.fn() } as any);
    const { req, headers } = signed(validBody);
    await expect(controller.events(req, headers, validBody)).rejects.toThrow(UnauthorizedException);
  });

  it('验签合法但载荷缺 eventId → 400，不进收件箱', async () => {
    const { controller, inbox } = setup();
    const bad = { type: validBody.type };
    const { req, headers } = signed(bad);
    await expect(controller.events(req, headers, bad)).rejects.toThrow(BadRequestException);
    expect(inbox.receive).not.toHaveBeenCalled();
  });

  it('未知类型 → 收件箱死信 → 4xx（让 mono 放进死信，不无限重试）', async () => {
    const { controller, inbox } = setup();
    inbox.receive.mockResolvedValueOnce({ status: 'dead_letter', reason: '未知事件类型' });
    const { req, headers } = signed(validBody);
    await expect(controller.events(req, headers, validBody)).rejects.toThrow(BadRequestException);
  });

  it('重复事件 → duplicate 标记', async () => {
    const { controller, inbox } = setup();
    inbox.receive.mockResolvedValueOnce({ status: 'duplicate', outcome: 'PROCESSED' });
    const { req, headers } = signed(validBody);
    const res = await controller.events(req, headers, validBody);
    expect(res).toEqual({ received: true, duplicate: true, outcome: 'PROCESSED' });
  });
});
