import { describe, expect, it, vi } from 'vitest';
import { SendEventService } from './send-event.service';

const MEMBER = { userId: 'emp1', corpId: 'corp1' };

function makeService() {
  const prisma = {
    contact: { findUnique: async () => ({ id: 'c1', nickname: '王女士' }) },
    sendEvent: {
      create: vi.fn().mockImplementation(({ data }: any) =>
        Promise.resolve({
          id: 'se1',
          source: data.source,
          strategy: data.strategy,
          adopted: data.adopted,
        }),
      ),
    },
  };
  const eventService = { emit: vi.fn() };
  const service = new SendEventService(prisma as any, eventService as any);
  return { service, prisma, eventService };
}

describe('SendEventService.recordGeneration', () => {
  it('落 msgType=generated + adopted=false 行；来源/风格白名单内保留；不打 touch.message_sent', async () => {
    const { service, prisma, eventService } = makeService();

    const r = await service.recordGeneration(
      {
        externalUserId: 'woKe_f1',
        generationId: 'gen_abc',
        strategy: 'A_RATIONAL',
        source: 'COPILOT',
        contentSnapshot: '姐，这款精华…',
      },
      MEMBER,
    );

    expect(r).toEqual({ id: 'se1' });
    expect(prisma.sendEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        memberUserId: 'emp1',
        corpId: 'corp1',
        contactId: 'c1',
        generationId: 'gen_abc',
        strategy: 'A_RATIONAL',
        source: 'COPILOT',
        msgType: 'generated',
        adopted: false,
        contentSnapshot: '姐，这款精华…',
      }),
    });
    // 生成不是客户触达：不发统一事件流
    expect(eventService.emit).not.toHaveBeenCalled();
  });

  it('来源/风格不在白名单落 undefined（防脏维度）；卡片来源即便误传也不产生生成语义之外的字段', async () => {
    const { service, prisma } = makeService();

    await service.recordGeneration(
      { externalUserId: 'woKe_f1', source: 'NOT_A_SOURCE', strategy: 'X_FAKE' },
      MEMBER,
    );

    const data = prisma.sendEvent.create.mock.calls[0][0].data;
    expect(data.source).toBeUndefined();
    expect(data.strategy).toBeUndefined();
    expect(data.msgType).toBe('generated');
    expect(data.adopted).toBe(false);
  });
});

describe('SendEventService.record（既有发送上报，回归护栏）', () => {
  it('msgType 收口 text|miniprogram，adopted 缺省 true，仍打 touch.message_sent', async () => {
    const { service, prisma, eventService } = makeService();

    await service.record({ externalUserId: 'woKe_f1', msgType: 'weird' }, MEMBER);

    const data = prisma.sendEvent.create.mock.calls[0][0].data;
    expect(data.msgType).toBe('text');
    expect(data.adopted).toBe(true);
    expect(eventService.emit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'touch.message_sent', dedupeKey: 'send-event:se1' }),
    );
  });
});

describe('SendEventService.memberStats（顶栏状态条静息数据）', () => {
  function makeStatsService(counts: number[]) {
    let call = 0;
    const prisma = {
      sendEvent: {
        count: vi.fn().mockImplementation(() => Promise.resolve(counts[call++])),
      },
    };
    const service = new SendEventService(prisma as any, { emit: vi.fn() } as any);
    return { service, prisma };
  }

  it('generated=起草流水数（msgType=generated）；assisted=递出产出物数（text/miniprogram 且 adopted）', async () => {
    const { service, prisma } = makeStatsService([12, 8]);

    const r = await service.memberStats(MEMBER);

    expect(r).toEqual({ generated: 12, assisted: 8 });
    expect(prisma.sendEvent.count).toHaveBeenCalledTimes(2);
    const [genWhere, assistWhere] = prisma.sendEvent.count.mock.calls.map((c: any[]) => c[0].where);
    // 两个口径都圈定在 member 自己身上，不串其他销售的数字
    expect(genWhere).toEqual({
      memberUserId: 'emp1',
      corpId: 'corp1',
      msgType: 'generated',
    });
    expect(assistWhere).toMatchObject({
      memberUserId: 'emp1',
      corpId: 'corp1',
      adopted: true,
    });
    expect(assistWhere.msgType).toEqual({ in: ['text', 'miniprogram'] });
  });
});
