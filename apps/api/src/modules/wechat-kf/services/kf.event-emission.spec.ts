import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WechatKfService } from './kf.service';

/**
 * KF 消息 → 统一事件流打点映射（vision §4.3 四源收敛之 conversation 源）：
 * - origin 3（客户）→ conversation.message_received；origin 5（接待人员）→ message_sent
 * - event 类消息（enter_session 等）与无 external_userid 的行不入流
 * - contactId 从会话冗余；dedupeKey=kf:<msgid>；occurredAt 用业务发送时间
 */
function makeService(persistedRows: any[]) {
  const prisma: any = {
    conversationMessage: { findMany: vi.fn().mockResolvedValue(persistedRows) },
  };
  const eventService: any = { emit: vi.fn(async () => null) };
  const service = Object.create(WechatKfService.prototype) as WechatKfService;
  (service as any).prisma = prisma;
  (service as any).eventService = eventService;
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { service, prisma, eventService };
}

describe('WechatKfService.emitKfMessageEvents', () => {
  beforeEach(() => vi.clearAllMocks());

  it('origin 3 → message_received；origin 5 → message_sent；身份键/dedupeKey/occurredAt 映射正确', async () => {
    const { service, eventService } = makeService([
      {
        id: 'm1',
        kfMsgId: 'msgid_1',
        sessionId: 's1',
        externalUserId: 'wo_x1',
        origin: 'CUSTOMER',
        type: 'TEXT',
        content: '这个含酒精吗？',
        sendTime: new Date('2026-10-14T10:00:00Z'),
        session: { contactId: 'c1' },
      },
      {
        id: 'm2',
        kfMsgId: 'msgid_2',
        sessionId: 's1',
        externalUserId: 'wo_x1',
        origin: 'SERVICER',
        type: 'TEXT',
        content: '不含，孕妇可用',
        sendTime: new Date('2026-10-14T10:01:00Z'),
        session: { contactId: 'c1' },
      },
    ]);
    await (service as any).emitKfMessageEvents([
      { msgid: 'msgid_1', origin: 3, msgtype: 'text', external_userid: 'wo_x1' },
      { msgid: 'msgid_2', origin: 5, msgtype: 'text', external_userid: 'wo_x1' },
    ]);
    expect(eventService.emit).toHaveBeenCalledTimes(2);
    expect(eventService.emit.mock.calls[0][0]).toMatchObject({
      type: 'conversation.message_received',
      contactId: 'c1',
      externalUserId: 'wo_x1',
      sessionId: 's1',
      dedupeKey: 'kf:msgid_1',
      payload: { messageId: 'm1', msgType: 'TEXT', textPreview: '这个含酒精吗？' },
    });
    expect(eventService.emit.mock.calls[1][0].type).toBe('conversation.message_sent');
    expect(eventService.emit.mock.calls[1][0].occurredAt).toEqual(new Date('2026-10-14T10:01:00Z'));
  });

  it('event 类消息与系统消息（origin 4）不入流', async () => {
    const { service, eventService } = makeService([]);
    await (service as any).emitKfMessageEvents([
      { msgid: 'e1', origin: 3, msgtype: 'event', external_userid: 'wo_x1' },
      { msgid: 's1', origin: 4, msgtype: 'text', external_userid: 'wo_x1' },
    ]);
    expect(eventService.emit).not.toHaveBeenCalled();
    expect((service as any).prisma.conversationMessage.findMany).not.toHaveBeenCalled();
  });

  it('无 external_userid 的行不入流；sendTime 缺省时不传 occurredAt', async () => {
    const { service, eventService } = makeService([
      {
        id: 'm3',
        kfMsgId: 'msgid_3',
        sessionId: 's2',
        externalUserId: 'wo_x2',
        origin: 'CUSTOMER',
        type: 'TEXT',
        content: 'hi',
        sendTime: null,
        session: null,
      },
    ]);
    await (service as any).emitKfMessageEvents([
      { msgid: 'msgid_3', origin: 3, msgtype: 'text', external_userid: 'wo_x2' },
    ]);
    const arg = eventService.emit.mock.calls[0][0];
    expect(arg.contactId).toBeUndefined();
    expect(arg.occurredAt).toBeUndefined();
    expect(arg.dedupeKey).toBe('kf:msgid_3');
  });
});
