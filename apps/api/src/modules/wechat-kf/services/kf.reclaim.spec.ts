import { afterEach, describe, expect, it, vi } from 'vitest';
import { WechatKfService } from './kf.service';

/**
 * 人工无响应回收（service_state=3 → AI 接管）语义：
 * - 顾问超阈值未响应 → trans(1) 回 AI（被拒降级 trans(4) 结束会话）+ 提示语 + 本地状态重置
 * - 阈值内 / 开关关闭 / 无锚点 / 双 trans 失败 → 保持人工（跳过自动回复）
 */

const TEN_MIN_AGO = new Date(Date.now() - 11 * 60_000);
const ONE_MIN_AGO = new Date(Date.now() - 1 * 60_000);

function createService(
  opts: {
    threshold?: string;
    lastHumanMsg?: Date | null;
    lastServicerMsg?: Date | null;
    noMessages?: boolean;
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
        // 第一次调用查 servicerUserId 非空（人工回复），第二次查 origin=SERVICER（兜底锚点）
        if (opts.noMessages) return Promise.resolve(null);
        if (where.servicerUserId) {
          return Promise.resolve(opts.lastHumanMsg ? { sendTime: opts.lastHumanMsg } : null);
        }
        return Promise.resolve(opts.lastServicerMsg ? { sendTime: opts.lastServicerMsg } : null);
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

  it('人工回复过但之后空闲超时 → 以人工最后回复时间为锚点回收', async () => {
    const { service, kfApiService } = createService({
      lastHumanMsg: TEN_MIN_AGO,
      lastServicerMsg: ONE_MIN_AGO, // 兜底锚点更新（AI 不在 state=3 期间回复，此处仅测优先级）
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

  it('trans(1) 被拒（官方未承诺 3→1）→ 降级 trans(4) 结束会话，回收成功', async () => {
    const { service, kfApiService, prisma } = createService({
      lastServicerMsg: TEN_MIN_AGO,
      transFailAt: [1], // trans(1) 被拒
    });
    const reclaimed = await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo');
    expect(reclaimed).toBe(true);
    expect(kfApiService.transKfServiceState).toHaveBeenNthCalledWith(1, 'wk', 'wo', 1);
    expect(kfApiService.transKfServiceState).toHaveBeenNthCalledWith(2, 'wk', 'wo', 4);
    expect(prisma.conversationSession.update).toHaveBeenCalled();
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
