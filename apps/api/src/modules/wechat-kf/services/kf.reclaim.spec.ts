import { afterEach, describe, expect, it, vi } from 'vitest';
import { WechatKfService } from './kf.service';

/**
 * 人工无响应回收（service_state=3 → AI 接管）+ 排队无人接待回收（service_state=2，fromQueue）语义：
 * - 顾问超阈值未响应 → trans(1) 回 AI（被拒降级 trans(4) 结束会话）+ 提示语 + 本地状态重置
 *   （仅 trans(1) 成功才发提示语/落库审计；trans(4) 结束会话后 send_msg 必被 95018 拒，不发不落库）
 * - 锚点 = 最近一条人工侧消息（指定人消息 servicerUserId 非空，或 SERVICER 话术），取时间最新者
 * - 排队场景额外兜底锚点：本轮首条顾客消息（企微侧直接入池、本地无转接话术时）
 * - 阈值内 / 开关关闭 / 无锚点 / 双 trans 失败 → 保持人工/排队（跳过自动回复）
 */

const TEN_MIN_AGO = new Date(Date.now() - 11 * 60_000);
const ONE_MIN_AGO = new Date(Date.now() - 1 * 60_000);

function createService(
  opts: {
    threshold?: string;
    lastHumanMsg?: Date | null;
    lastServicerMsg?: Date | null;
    noMessages?: boolean;
    firstCustomerMsg?: Date | null;
    transFailAt?: number[]; // 失败的调用序号（1-based；[1]=trans(1) 被拒，[1,2]=双失败）
    noSession?: boolean;
  } = {},
) {
  const prisma = {
    conversationSession: {
      findUnique: vi
        .fn()
        .mockResolvedValue(
          opts.noSession ? null : { id: 'session1', contactId: 'contact1', resetAt: null },
        ),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    conversationMessage: {
      findFirst: vi.fn().mockImplementation(({ where }: any) => {
        if (opts.noMessages) return Promise.resolve(null);
        if (where.origin === 'CUSTOMER') {
          return Promise.resolve(
            opts.firstCustomerMsg ? { sendTime: opts.firstCustomerMsg } : null,
          );
        }
        // 锚点查询（servicerUserId 非空 OR origin=SERVICER）：DB orderBy sendTime desc 返回两者中最新
        const candidates = [opts.lastHumanMsg, opts.lastServicerMsg].filter(
          (d): d is Date => d != null,
        );
        if (candidates.length === 0) return Promise.resolve(null);
        return Promise.resolve({
          sendTime: new Date(Math.max(...candidates.map((d) => d.getTime()))),
        });
      }),
      create: vi.fn().mockResolvedValue({}),
    },
    contact: { update: vi.fn().mockResolvedValue({}) },
  };
  let transCalls = 0;
  const kfApiService = {
    getKfServiceState: vi.fn().mockResolvedValue({ service_state: 3 }),
    transKfServiceState: vi.fn().mockImplementation(() => {
      transCalls += 1;
      if (opts.transFailAt?.includes(transCalls)) {
        return Promise.reject(new Error(`trans errcode 500`));
      }
      return Promise.resolve({});
    }),
    sendText: vi.fn().mockResolvedValue({}),
  };
  const settingsMap: Record<string, string | undefined> = {
    KF_HUMAN_IDLE_RECLAIM_MINUTES: opts.threshold ?? '10',
  };
  const settings = { get: vi.fn((key: string) => settingsMap[key]) };

  const service = new WechatKfService(
    kfApiService as any,
    settings as any,
    prisma as any,
    null as any, // redisService
    null as any, // salesLlmService
    null as any, // knowledge
    null as any, // kfIntentService
    null as any, // kfAgentService
    null as any, // customerProfileService
    null as any, // replyActions（reclaim 路径不触达出站动作层）
    null as any, // compliance（正常回复无违规词，不触达拦截）
    null as any, // pipelineInterpreter（KF_PIPELINE_ENABLED 未开，不触达）
    { emit: vi.fn(async () => null) } as any, // eventService
    { applyMerge: vi.fn(async () => null), syncKfBatchUnionId: vi.fn(async () => 0) } as any, // oneidMerge
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { service, kfApiService, prisma, settings };
}

describe('reclaimIfHumanIdle', () => {
  afterEach(() => vi.restoreAllMocks());

  it('顾问 11 分钟未响应（锚点=转人工话术）→ trans(1) 回 AI + 提示语 + 状态重置 ESCALATED→GREETING', async () => {
    const { service, kfApiService, prisma } = createService({
      lastServicerMsg: TEN_MIN_AGO, // 无人工回复，兜底锚点 = 转人工话术时间
    });
    const reclaimed = await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo');
    expect(reclaimed).toBe(true);
    expect(kfApiService.transKfServiceState).toHaveBeenCalledWith('wk', 'wo', 1);
    expect(kfApiService.sendText).toHaveBeenCalledWith(
      'wk',
      'wo',
      expect.stringContaining('顾问暂时不在线'),
    );
    expect(prisma.conversationSession.update).toHaveBeenCalledWith({
      where: { id: 'session1' },
      data: { state: 'GREETING', servicerUserId: null, kfServiceState: 1 },
    });
    expect(prisma.contact.update).toHaveBeenCalledWith({
      where: { id: 'contact1' },
      data: { status: 'ACTIVE' },
    });
    // 回收审计落库
    const audit = prisma.conversationMessage.create.mock.calls[0][0].data;
    expect(audit.internalNote).toContain('human_idle_reclaim');
  });

  it('人工回复与 SERVICER 话术并存 → 取时间最新者为锚点（更新信号不被旧消息覆盖）', async () => {
    // 2026-10-15 实测回归：旧指定人名片（10min 前）压住新转接话术（1min 前）导致刚转接即误回收
    const { service, kfApiService } = createService({
      lastHumanMsg: TEN_MIN_AGO,
      lastServicerMsg: ONE_MIN_AGO, // 最新信号 = 转接话术（1 分钟前）→ 阈值内，不回收
    });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(false);
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
  });

  it('两类人工侧消息都已超时 → 以最新者（仍在阈值外）回收', async () => {
    const { service, kfApiService } = createService({
      lastHumanMsg: TEN_MIN_AGO,
      lastServicerMsg: new Date(Date.now() - 12 * 60_000),
    });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(true);
    expect(kfApiService.transKfServiceState).toHaveBeenCalledTimes(1);
  });

  it('顾问 1 分钟前刚回复（阈值内）→ 保持人工不回收', async () => {
    const { service, kfApiService } = createService({
      lastHumanMsg: ONE_MIN_AGO,
      lastServicerMsg: ONE_MIN_AGO,
    });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(false);
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
    expect(kfApiService.sendText).not.toHaveBeenCalled();
  });

  it('刚转人工（转人工话术 1 分钟前，接待人未响应）→ 不抢跑，保持人工', async () => {
    const { service, kfApiService } = createService({ lastServicerMsg: ONE_MIN_AGO });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(false);
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
  });

  it('阈值配置为 0 → 功能关闭，直接保持人工', async () => {
    const { service, kfApiService } = createService({
      threshold: '0',
      lastServicerMsg: TEN_MIN_AGO,
    });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(false);
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
  });

  it('本地无任何 SERVICER 消息（状态与台账不同步）→ 保守不回收', async () => {
    const { service, kfApiService } = createService({ noMessages: true });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(false);
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
  });

  it('trans(1) 被拒（官方未承诺 3→1）→ 降级 trans(4) 结束会话，回收成功但不发提示语不落库', async () => {
    const { service, kfApiService, prisma } = createService({
      lastServicerMsg: TEN_MIN_AGO,
      transFailAt: [1], // trans(1) 被拒
    });
    const reclaimed = await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo');
    expect(reclaimed).toBe(true);
    expect(kfApiService.transKfServiceState).toHaveBeenNthCalledWith(1, 'wk', 'wo', 1);
    expect(kfApiService.transKfServiceState).toHaveBeenNthCalledWith(2, 'wk', 'wo', 4);
    expect(prisma.conversationSession.update).toHaveBeenCalled();
    // trans(4) 结束会话后 service_state=4，提示语无处可达（95018）：不发也不落库
    expect(kfApiService.sendText).not.toHaveBeenCalled();
    expect(prisma.conversationMessage.create).not.toHaveBeenCalled();
  });

  it('trans(1) 与 trans(4) 都失败 → 保持人工，不重置状态不发提示语', async () => {
    const { service, kfApiService, prisma } = createService({
      lastServicerMsg: TEN_MIN_AGO,
      transFailAt: [1, 2], // 双失败
    });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(false);
    expect(kfApiService.sendText).not.toHaveBeenCalled();
    expect(prisma.conversationSession.update).not.toHaveBeenCalled();
    expect(prisma.contact.update).not.toHaveBeenCalled();
  });

  it('会话不存在 → 保持人工', async () => {
    const { service, kfApiService } = createService({ noSession: true });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(false);
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
  });

  it('平台参数文案覆盖默认提示语', async () => {
    const { service, kfApiService } = createService({
      lastServicerMsg: TEN_MIN_AGO,
    });
    (service as any).settings.get = vi.fn((key: string) =>
      key === 'KF_HUMAN_IDLE_RECLAIM_MINUTES'
        ? '10'
        : key === 'KF_RECLAIM_REPLY'
          ? '顾问忙，我来帮您'
          : undefined,
    );
    await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo');
    expect(kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo', '顾问忙，我来帮您');
  });
});

describe('reclaimIfHumanIdle: fromQueue（待接入池排队回收）', () => {
  afterEach(() => vi.restoreAllMocks());

  it('排队场景：本地有转接话术（SERVICER 锚点）且已超阈值 → 回收回 AI', async () => {
    const { service, kfApiService, prisma } = createService({
      lastServicerMsg: TEN_MIN_AGO, // 转接话术 ≈ 入池时刻，无人接单
    });
    const reclaimed = await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo', {
      fromQueue: true,
    });
    expect(reclaimed).toBe(true);
    expect(kfApiService.transKfServiceState).toHaveBeenCalledWith('wk', 'wo', 1);
    expect(prisma.conversationSession.update).toHaveBeenCalledWith({
      where: { id: 'session1' },
      data: { state: 'GREETING', servicerUserId: null, kfServiceState: 1 },
    });
  });

  it('排队场景：本地无转接话术（企微侧直接入池）→ 兜底锚点 = 本轮首条顾客消息，超阈值回收', async () => {
    const { service, kfApiService } = createService({
      firstCustomerMsg: TEN_MIN_AGO, // 顾客首轮消息后入池，无人接待至今
    });
    const reclaimed = await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo', {
      fromQueue: true,
    });
    expect(reclaimed).toBe(true);
    expect(kfApiService.transKfServiceState).toHaveBeenCalledWith('wk', 'wo', 1);
    expect(kfApiService.sendText).toHaveBeenCalled();
  });

  it('排队场景：首条顾客消息在阈值内 → 保持排队不回收（等人工接单）', async () => {
    const { service, kfApiService } = createService({
      firstCustomerMsg: ONE_MIN_AGO,
    });
    expect(
      await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo', { fromQueue: true }),
    ).toBe(false);
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
  });

  it('非排队场景（state=3）无任何 SERVICER 锚点 → 仍保守不回收（不启用顾客消息兜底）', async () => {
    const { service, kfApiService } = createService({
      firstCustomerMsg: TEN_MIN_AGO,
    });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(false);
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
  });
});
