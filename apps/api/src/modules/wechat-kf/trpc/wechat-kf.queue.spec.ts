import { describe, it, expect, beforeEach, vi } from 'vitest';
import { router, setSettingsService, setWechatKfApiService } from '../../../trpc/trpc';
import { createCaller } from '../../../test/prisma-mock';
import { sessionRouter } from './wechat-kf.router';

/**
 * session.escalationQueue（待接入队列只读视图）：
 * - 只圈 kfServiceState 2(待接入池)/3(人工接待) 的会话
 * - 等待锚点与 reclaimIfHumanIdle 同语义：本轮最近一条人工侧消息 → 排队兜底本轮首条顾客消息
 * - 超过 KF_HUMAN_IDLE_RECLAIM_MINUTES → dueForReclaim=true（只标记，不动作）
 * - 阈值关闭（<=0）→ 恒 false；无锚点 → waitingSince=null 且不标超期
 */
describe('wechatKf.session.escalationQueue', () => {
  let prisma: any;
  let caller: any;
  let settingsGet: any;

  const sessionRow = (overrides: Record<string, any> = {}) => ({
    id: 's1',
    openKfId: 'wk_a',
    sessionKey: 'wk_a:wo_1',
    state: 'ESCALATED',
    kfServiceState: 2,
    servicerUserId: null,
    sessionRound: 1,
    resetAt: new Date('2026-11-01T00:00:00Z'),
    lastActiveAt: new Date('2026-11-01T08:00:00Z'),
    contact: { id: 'c1', nickname: '张三', openId: 'wo_1' },
    ...overrides,
  });

  beforeEach(() => {
    settingsGet = vi.fn(() => '10');
    setSettingsService({ get: settingsGet } as any);
    setWechatKfApiService({} as any);

    const { caller: rootCaller, prisma: prismaMock } = createCaller(
      router({ session: sessionRouter }),
      {
        _extraModels: ['conversationSession', 'conversationMessage'],
        user: { id: 'admin1', permissions: ['kf:read'], roles: [] },
      },
    );
    caller = (rootCaller as any).session;
    prisma = prismaMock;
  });

  it('排队会话无人工侧消息时，用本轮首条顾客消息衡量排队时长；超阈值 → dueForReclaim', async () => {
    const customerMsgTime = new Date(Date.now() - 30 * 60_000); // 等 30 分钟 > 阈值 10 分钟
    prisma.conversationSession.findMany.mockResolvedValue([sessionRow()]);
    prisma.conversationMessage.findMany.mockResolvedValue([]); // 无升级原因消息
    // 第一次 findFirst = 人工侧锚点（无）；第二次 = 顾客首条（排队兜底）
    prisma.conversationMessage.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ sendTime: customerMsgTime });

    const res = await caller.escalationQueue({ limit: 100 });

    expect(prisma.conversationSession.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { kfServiceState: { in: [2, 3] } },
      }),
    );
    expect(res.reclaimThresholdMinutes).toBe(10);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].waitingSince).toBe(customerMsgTime.toISOString());
    expect(res.items[0].dueForReclaim).toBe(true);
  });

  it('人工侧已回复且仍在窗口内 → 空闲时间从最近人工侧消息起算，不标超期', async () => {
    const servicerMsgTime = new Date(Date.now() - 2 * 60_000); // 2 分钟前 < 阈值 10 分钟
    prisma.conversationSession.findMany.mockResolvedValue([
      sessionRow({ id: 's2', kfServiceState: 3, servicerUserId: 'zhang_san' }),
    ]);
    prisma.conversationMessage.findMany.mockResolvedValue([
      {
        sessionId: 's2',
        escalationReason: '客户情绪激动',
        sendTime: new Date('2026-11-01T08:00:00Z'),
      },
    ]);
    prisma.conversationMessage.findFirst.mockResolvedValueOnce({ sendTime: servicerMsgTime });

    const res = await caller.escalationQueue();

    // 人工侧锚点命中后不再查顾客兜底锚点
    expect(prisma.conversationMessage.findFirst).toHaveBeenCalledTimes(1);
    expect(res.items[0].escalationReason).toBe('客户情绪激动');
    expect(res.items[0].servicerUserId).toBe('zhang_san');
    expect(res.items[0].dueForReclaim).toBe(false);
    expect(res.items[0].waitingMinutes).toBe(2);
  });

  it('阈值关闭（<=0）→ reclaimThresholdMinutes=null 且不标超期', async () => {
    settingsGet.mockReturnValue('0');
    prisma.conversationSession.findMany.mockResolvedValue([sessionRow()]);
    prisma.conversationMessage.findMany.mockResolvedValue([]);
    prisma.conversationMessage.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ sendTime: new Date(Date.now() - 120 * 60_000) });

    const res = await caller.escalationQueue();

    expect(res.reclaimThresholdMinutes).toBeNull();
    expect(res.items[0].dueForReclaim).toBe(false);
  });

  it('无任何锚点（状态与台账不同步）→ waitingSince=null 且保守不标超期', async () => {
    prisma.conversationSession.findMany.mockResolvedValue([sessionRow()]);
    prisma.conversationMessage.findMany.mockResolvedValue([]);
    prisma.conversationMessage.findFirst.mockResolvedValue(null);

    const res = await caller.escalationQueue();

    expect(res.items[0].waitingSince).toBeNull();
    expect(res.items[0].waitingMinutes).toBeNull();
    expect(res.items[0].dueForReclaim).toBe(false);
  });

  it('升级原因只认本轮（resetAt 起），上一轮的历史原因不带入', async () => {
    prisma.conversationSession.findMany.mockResolvedValue([
      sessionRow({ resetAt: new Date('2026-11-01T00:00:00Z') }),
    ]);
    // findMany orderBy sendTime desc → 最新在前；首条是上一轮的，应跳过
    prisma.conversationMessage.findMany.mockResolvedValue([
      {
        sessionId: 's1',
        escalationReason: '上一轮原因',
        sendTime: new Date('2026-10-31T00:00:00Z'),
      },
      {
        sessionId: 's1',
        escalationReason: '本轮售后压力',
        sendTime: new Date('2026-11-01T08:00:00Z'),
      },
    ]);
    prisma.conversationMessage.findFirst.mockResolvedValue({
      sendTime: new Date(Date.now() - 60_000),
    });

    const res = await caller.escalationQueue();
    expect(res.items[0].escalationReason).toBe('本轮售后压力');
  });

  it('等待最久的排最前（含无锚点会话沉底）', async () => {
    prisma.conversationSession.findMany.mockResolvedValue([
      sessionRow({ id: 'fresh' }),
      sessionRow({ id: 'stale' }),
    ]);
    prisma.conversationMessage.findMany.mockResolvedValue([]);
    prisma.conversationMessage.findFirst
      // fresh：人工侧 1 分钟前
      .mockResolvedValueOnce({ sendTime: new Date(Date.now() - 60_000) })
      // stale：人工侧 60 分钟前
      .mockResolvedValueOnce({ sendTime: new Date(Date.now() - 60 * 60_000) });

    const res = await caller.escalationQueue();
    expect(res.items.map((i: any) => i.id)).toEqual(['stale', 'fresh']);
    expect(res.items[0].dueForReclaim).toBe(true);
    expect(res.items[1].dueForReclaim).toBe(false);
  });
});
