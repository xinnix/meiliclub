import { afterEach, describe, expect, it, vi } from 'vitest';
import { WechatKfService } from './kf.service';

/**
 * 人工无响应回收（service_state=3 人工 / 2 排队）语义（2026-10-16 企微状态机实测修订）：
 * - 实测 95016 拒绝矩阵：排队 2→1 / 2→4 拒、人工 3→1 拒——「直转智能助手」在任何人工态不可达
 * - 唯一回收路径：指定成员接单（→3，WX_WORK_CONTACT_CARD_USERID）→ 凭 msg_code 发提示语
 *   → 结束会话（→4）；顾客下条消息回 state=0，主链路 0→1 转回 AI
 * - 锚点 = 最近一条人工侧消息（指定人消息 servicerUserId 非空，或 SERVICER 话术），取时间最新者
 * - 无人工侧锚点时兜底锚点 = 本轮首条顾客消息（企微侧直接入池/企微后台原生分配人工，本地均无人工侧消息；
 *   2026-11-20 生产实证 state=3 且无 SERVICER 消息的场景此前保守不回收 = 顾客被永久静默）
 * - 阈值内 / 开关关闭 / 连顾客消息都没有 / 未配置接单成员 / 接单或结束失败 → 保持人工/排队（跳过自动回复）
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
    transFailAt?: number[]; // 失败的调用序号（1-based；[1]=接单(→3) 被拒，[2]=结束(→4) 被拒）
    noSession?: boolean;
    noCardUserid?: boolean;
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
        return Promise.reject(new Error(`trans errcode 95016`));
      }
      // trans 成功响应带 msg_code（事件响应消息凭证），接单(→3) 时返回
      return Promise.resolve({ errcode: 0, msg_code: 'TRANS_MSG_CODE' });
    }),
    sendMsgOnEvent: vi.fn().mockResolvedValue({}),
    humanServicerUserid: opts.noCardUserid ? '' : 'xinnix',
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
    { formatForPrompt: vi.fn(() => '') } as any, // contactMemory（空记忆卡不注入）
    { buildMemorySection: async () => undefined } as any, // userServiceProfile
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

  it('顾问 11 分钟未响应（锚点=转人工话术）→ 接单(→3) + msg_code 提示语 + 结束(→4) + 状态重置', async () => {
    const { service, kfApiService, prisma } = createService({
      lastServicerMsg: TEN_MIN_AGO, // 无人工回复，兜底锚点 = 转人工话术时间
    });
    const reclaimed = await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo');
    expect(reclaimed).toBe(true);
    // 接单与结束都指定接单成员（企微要求 trans(3) servicer 必填；→4 同人收尾）
    expect(kfApiService.transKfServiceState).toHaveBeenNthCalledWith(1, 'wk', 'wo', 3, 'xinnix');
    expect(kfApiService.transKfServiceState).toHaveBeenNthCalledWith(2, 'wk', 'wo', 4, 'xinnix');
    // 提示语凭接单 msg_code 走事件消息
    expect(kfApiService.sendMsgOnEvent).toHaveBeenCalledWith(
      'TRANS_MSG_CODE',
      expect.stringContaining('顾问暂时不在线'),
    );
    expect(prisma.conversationSession.update).toHaveBeenCalledWith({
      where: { id: 'session1' },
      data: { state: 'GREETING', servicerUserId: null, kfServiceState: 4 },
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
    expect(kfApiService.transKfServiceState).toHaveBeenCalledTimes(2);
  });

  it('顾问 1 分钟前刚回复（阈值内）→ 保持人工不回收', async () => {
    const { service, kfApiService } = createService({
      lastHumanMsg: ONE_MIN_AGO,
      lastServicerMsg: ONE_MIN_AGO,
    });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(false);
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
    expect(kfApiService.sendMsgOnEvent).not.toHaveBeenCalled();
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

  it('未配置 WX_WORK_CONTACT_CARD_USERID → 无法接单，保守不回收', async () => {
    const { service, kfApiService } = createService({
      lastServicerMsg: TEN_MIN_AGO,
      noCardUserid: true,
    });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(false);
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
  });

  it('接单(→3) 被拒 → 保持原接待状态，不重置不发提示语', async () => {
    const { service, kfApiService, prisma } = createService({
      lastServicerMsg: TEN_MIN_AGO,
      transFailAt: [1],
    });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(false);
    expect(kfApiService.sendMsgOnEvent).not.toHaveBeenCalled();
    expect(prisma.conversationSession.update).not.toHaveBeenCalled();
    expect(prisma.contact.update).not.toHaveBeenCalled();
  });

  it('接单成功但结束(→4) 被拒 → 保持人工（已被接单），不重置状态', async () => {
    const { service, kfApiService, prisma } = createService({
      lastServicerMsg: TEN_MIN_AGO,
      transFailAt: [2],
    });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(false);
    expect(kfApiService.sendMsgOnEvent).toHaveBeenCalledTimes(1); // 提示语已发（msg_code 有效）
    expect(prisma.conversationSession.update).not.toHaveBeenCalled();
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
    expect(kfApiService.sendMsgOnEvent).toHaveBeenCalledWith('TRANS_MSG_CODE', '顾问忙，我来帮您');
  });
});

describe('reclaimIfHumanIdle: 兜底锚点（本地无人工侧消息）', () => {
  afterEach(() => vi.restoreAllMocks());

  it('排队场景：本地有转接话术（SERVICER 锚点）且已超阈值 → 接单+结束回收（2→1/2→4 均被企微拒）', async () => {
    const { service, kfApiService, prisma } = createService({
      lastServicerMsg: TEN_MIN_AGO, // 转接话术 ≈ 入池时刻，无人接单
    });
    const reclaimed = await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo');
    expect(reclaimed).toBe(true);
    expect(kfApiService.transKfServiceState).toHaveBeenNthCalledWith(1, 'wk', 'wo', 3, 'xinnix');
    expect(kfApiService.transKfServiceState).toHaveBeenNthCalledWith(2, 'wk', 'wo', 4, 'xinnix');
    expect(prisma.conversationSession.update).toHaveBeenCalledWith({
      where: { id: 'session1' },
      data: { state: 'GREETING', servicerUserId: null, kfServiceState: 4 },
    });
  });

  it('排队场景：本地无转接话术（企微侧直接入池）→ 兜底锚点 = 本轮首条顾客消息，超阈值回收', async () => {
    const { service, kfApiService } = createService({
      firstCustomerMsg: TEN_MIN_AGO, // 顾客首轮消息后入池，无人接待至今
    });
    const reclaimed = await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo');
    expect(reclaimed).toBe(true);
    expect(kfApiService.sendMsgOnEvent).toHaveBeenCalledTimes(1);
  });

  it('排队场景：首条顾客消息在阈值内 → 保持排队不回收（等人工接单）', async () => {
    const { service, kfApiService } = createService({
      firstCustomerMsg: ONE_MIN_AGO,
    });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(false);
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
  });

  it('人工接待中（state=3）企微侧直接分配、无任何 SERVICER 消息 → 兜底锚点 = 首条顾客消息，超阈值回收（2026-11-20 生产实证场景）', async () => {
    const { service, kfApiService } = createService({
      firstCustomerMsg: TEN_MIN_AGO, // 企微后台原生分配人工后接待人员一直未响应
    });
    const reclaimed = await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo');
    expect(reclaimed).toBe(true);
    expect(kfApiService.transKfServiceState).toHaveBeenNthCalledWith(1, 'wk', 'wo', 3, 'xinnix');
    expect(kfApiService.transKfServiceState).toHaveBeenNthCalledWith(2, 'wk', 'wo', 4, 'xinnix');
  });

  it('人工接待中（state=3）兜底锚点在阈值内 → 保持人工不回收', async () => {
    const { service, kfApiService } = createService({
      firstCustomerMsg: ONE_MIN_AGO,
    });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(false);
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
  });

  it('人工接待中（state=3）连本轮顾客消息都没有（resetAt 边界）→ 保守不回收', async () => {
    const { service, kfApiService } = createService({ noMessages: true });
    expect(await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo')).toBe(false);
    expect(kfApiService.transKfServiceState).not.toHaveBeenCalled();
  });

  it('回收锚点排除欢迎语两哨兵（TEXT 能力介绍 + B3 活码图行，前缀匹配，自动话术非人工响应）；管理端队列页锚点须与此处同源', async () => {
    const { service, prisma } = createService({ lastServicerMsg: TEN_MIN_AGO });
    await (service as any).reclaimIfHumanIdle('wk', 'wo', 'wk:wo');
    const where = prisma.conversationMessage.findFirst.mock.calls[0][0].where;
    expect(where.OR).toEqual([
      { servicerUserId: { not: null } },
      {
        origin: 'SERVICER',
        OR: [
          { internalNote: null },
          { internalNote: { not: { startsWith: 'enter_session_welcome' } } },
        ],
      },
    ]);
  });
});
