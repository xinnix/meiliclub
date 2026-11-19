import { afterEach, describe, expect, it, vi } from 'vitest';
import { WechatKfService } from './kf.service';

/**
 * 进会话欢迎语（enter_session 事件）语义：
 * - 事件带 welcome_code → 官方 send_msg_on_event 通道（20 秒有效，不受 48h 交互窗口限制）+ 哨兵落库
 * - 无 code（48h 内已收过欢迎语或已发过消息）：48h 内有客户消息 → sendText 兜底；无 → 按微信规则跳过
 * - 会话不存在（首次进入未建档，纯事件批不建 contact/session）→ 兜底建档后继续发送（2026-11-20：
 *   此前直接跳过 = 首次进入永远收不到欢迎语）
 * - session 口径幂等（哨兵已存在不重发）；every 口径（默认）重发
 * - 排队中（state=2）跳过；人工接待中（state=3）仅真人已响应后跳过（原生分配待响应仍发）；
 *   开关关闭全跳过；发送失败不炸 sync；同批去重；其他事件不触发
 */

const SESSION = { id: 'session1', contactId: 'contact1', resetAt: null as Date | null };

function createService(
  opts: {
    existingWelcome?: boolean;
    noRecentCustomerMsg?: boolean;
    settingsMap?: Record<string, string>;
    serviceState?: number;
    stateQueryError?: Error;
    sendTextError?: Error;
    sendEventError?: Error;
    noSession?: boolean;
    /** state=3 时本轮是否已有真人侧消息（默认 true = 已响应）；false = 原生分配待响应 */
    humanReplied?: boolean;
  } = {},
) {
  const prisma = {
    contact: {
      upsert: vi.fn().mockResolvedValue({ id: 'contact_new' }),
    },
    conversationSession: {
      findUnique: vi.fn().mockResolvedValue(opts.noSession ? null : { ...SESSION }),
      create: vi
        .fn()
        .mockImplementation(({ data }: any) =>
          Promise.resolve({ ...SESSION, id: 'session_new', contactId: data.contactId }),
        ),
    },
    conversationMessage: {
      // 按入参分流：哨兵查询（where.internalNote）/ 人工响应查询（where.servicerUserId）/
      // 48h 可达性查询（where.origin）共用 findFirst
      findFirst: vi.fn(async (args: any) => {
        if (args?.where?.internalNote !== undefined) {
          return opts.existingWelcome ? { id: 'sent' } : null;
        }
        if (args?.where?.servicerUserId !== undefined) {
          return opts.humanReplied === false ? null : { id: 'human1' };
        }
        return opts.noRecentCustomerMsg ? null : { id: 'm1' };
      }),
      create: vi.fn().mockResolvedValue({}),
    },
  };
  const kfApiService = {
    getKfServiceState: opts.stateQueryError
      ? vi.fn().mockRejectedValue(opts.stateQueryError)
      : vi.fn().mockResolvedValue({ service_state: opts.serviceState ?? 1 }),
    sendMsgOnEvent: opts.sendEventError
      ? vi.fn().mockRejectedValue(opts.sendEventError)
      : vi.fn().mockResolvedValue({}),
    sendText: opts.sendTextError
      ? vi.fn().mockRejectedValue(opts.sendTextError)
      : vi.fn().mockResolvedValue({}),
  };
  const settingsMap: Record<string, string | undefined> = {
    LLM_MAX_HISTORY_MESSAGES: '20',
    ...opts.settingsMap,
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
    null as any, // replyActions（welcome 路径不触达出站动作层）
    null as any, // compliance（正常回复无违规词，不触达拦截）
    null as any, // pipelineInterpreter（KF_PIPELINE_ENABLED 未开，不触达）
    { emit: vi.fn(async () => null) } as any, // eventService
    { applyMerge: vi.fn(async () => null), syncKfBatchUnionId: vi.fn(async () => 0) } as any, // oneidMerge
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { service, kfApiService, prisma, settings };
}

function enterSessionMsg(externalUserid = 'wo_c1', welcomeCode: string | null = 'WC1') {
  return {
    msgid: 'msg_enter',
    origin: 3,
    msgtype: 'event',
    external_userid: externalUserid,
    event: { event_type: 'enter_session', ...(welcomeCode ? { welcome_code: welcomeCode } : {}) },
  };
}

async function runSync(service: WechatKfService, msgs: any[], openKfId = 'wk') {
  await (service as any).syncWelcomeOnEnterSession(openKfId, msgs);
}

describe('syncWelcomeOnEnterSession', () => {
  afterEach(() => vi.restoreAllMocks());

  it('带 welcome_code → 官方 send_msg_on_event 通道 + 哨兵落库（不走 sendText）', async () => {
    const { service, kfApiService, prisma } = createService();
    await runSync(service, [enterSessionMsg()]);

    expect(kfApiService.sendMsgOnEvent).toHaveBeenCalledWith(
      'WC1',
      expect.stringContaining('我可以帮您'),
    );
    expect(kfApiService.sendText).not.toHaveBeenCalled();
    const welcome = prisma.conversationMessage.create.mock.calls[0][0].data;
    expect(welcome).toMatchObject({
      role: 'assistant',
      type: 'TEXT',
      origin: 'SERVICER',
      internalNote: 'enter_session_welcome',
    });
  });

  it('平台参数文案覆盖内置默认', async () => {
    const { service, kfApiService } = createService({
      settingsMap: { KF_ENTER_WELCOME_TEXT: '自定义欢迎语' },
    });
    await runSync(service, [enterSessionMsg()]);
    expect(kfApiService.sendMsgOnEvent).toHaveBeenCalledWith('WC1', '自定义欢迎语');
  });

  it('无 code + 48h 内有客户消息 → sendText 兜底（48h 窗口已开）', async () => {
    const { service, kfApiService, prisma } = createService();
    await runSync(service, [enterSessionMsg('wo_c1', null)]);

    expect(kfApiService.sendText).toHaveBeenCalledWith(
      'wk',
      'wo_c1',
      expect.stringContaining('我可以帮您'),
    );
    expect(kfApiService.sendMsgOnEvent).not.toHaveBeenCalled();
    expect(prisma.conversationMessage.create).toHaveBeenCalled();
  });

  it('无 code + 48h 内无客户交互 → 按微信规则跳过（不发送、哨兵不落库）', async () => {
    const { service, kfApiService, prisma } = createService({ noRecentCustomerMsg: true });
    await runSync(service, [enterSessionMsg('wo_c1', null)]);

    expect(kfApiService.sendText).not.toHaveBeenCalled();
    expect(kfApiService.sendMsgOnEvent).not.toHaveBeenCalled();
    expect(prisma.conversationMessage.create).not.toHaveBeenCalled();
  });

  it('every 口径（默认，MODE 未设）→ 哨兵已存在也重发', async () => {
    const { service, kfApiService } = createService({ existingWelcome: true });
    await runSync(service, [enterSessionMsg()]);
    expect(kfApiService.sendMsgOnEvent).toHaveBeenCalledTimes(1);
  });

  it('session 口径 → 哨兵已存在不重发；无哨兵才发', async () => {
    const first = createService({
      settingsMap: { KF_ENTER_WELCOME_MODE: 'session' },
    });
    await runSync(first.service, [enterSessionMsg()]);
    expect(first.kfApiService.sendMsgOnEvent).toHaveBeenCalledTimes(1);

    const second = createService({
      existingWelcome: true,
      settingsMap: { KF_ENTER_WELCOME_MODE: 'session' },
    });
    await runSync(second.service, [enterSessionMsg()]);
    expect(second.kfApiService.sendMsgOnEvent).not.toHaveBeenCalled();
    expect(second.kfApiService.sendText).not.toHaveBeenCalled();
  });

  it('人工接待中（service_state=3）真人已响应 → 跳过（机器人在人工服务时插话失礼）', async () => {
    const { service, kfApiService } = createService({ serviceState: 3 });
    await runSync(service, [enterSessionMsg()]);
    expect(kfApiService.sendMsgOnEvent).not.toHaveBeenCalled();
    expect(kfApiService.sendText).not.toHaveBeenCalled();
  });

  it('人工接待中（service_state=3）企微原生分配待响应（真人未发言）→ 仍发（2026-11-20）', async () => {
    const { service, kfApiService } = createService({ serviceState: 3, humanReplied: false });
    await runSync(service, [enterSessionMsg()]);
    expect(kfApiService.sendMsgOnEvent).toHaveBeenCalledTimes(1);
  });

  it('待接入池排队中（service_state=2）→ 跳过（欢迎语境与排队冲突且刷新回收锚点，2026-11-20）', async () => {
    const { service, kfApiService } = createService({ serviceState: 2 });
    await runSync(service, [enterSessionMsg()]);
    expect(kfApiService.sendMsgOnEvent).not.toHaveBeenCalled();
    expect(kfApiService.sendText).not.toHaveBeenCalled();
  });

  it('接待状态查询失败 → 按可发处理，不跳过', async () => {
    const { service, kfApiService } = createService({ stateQueryError: new Error('api down') });
    await runSync(service, [enterSessionMsg()]);
    expect(kfApiService.sendMsgOnEvent).toHaveBeenCalledTimes(1);
  });

  it('send_msg_on_event 失败 → 不炸 sync（resolve 收敛），哨兵不落库', async () => {
    const { service, prisma } = createService({ sendEventError: new Error('code 已失效') });
    await expect(runSync(service, [enterSessionMsg()])).resolves.toBeUndefined();
    expect(prisma.conversationMessage.create).not.toHaveBeenCalled();
  });

  it('sendText 兜底失败 → 不炸 sync，哨兵不落库', async () => {
    const { service, prisma } = createService({ sendTextError: new Error('发送被拒') });
    await expect(runSync(service, [enterSessionMsg('wo_c1', null)])).resolves.toBeUndefined();
    expect(prisma.conversationMessage.create).not.toHaveBeenCalled();
  });

  it('KF_ENTER_WELCOME_ENABLED=false → 全跳过（不查会话不查状态）', async () => {
    const { service, kfApiService, prisma } = createService({
      settingsMap: { KF_ENTER_WELCOME_ENABLED: 'false' },
    });
    await runSync(service, [enterSessionMsg()]);
    expect(kfApiService.sendMsgOnEvent).not.toHaveBeenCalled();
    expect(prisma.conversationSession.findUnique).not.toHaveBeenCalled();
  });

  it('非 enter_session 事件与普通消息不触发', async () => {
    const { service, kfApiService } = createService();
    await runSync(service, [
      {
        msgid: 'm1',
        origin: 4,
        msgtype: 'event',
        external_userid: 'wo_c1',
        event: { event_type: 'session_status_change' },
      },
      {
        msgid: 'm2',
        origin: 3,
        msgtype: 'text',
        external_userid: 'wo_c1',
        text: { content: '你好' },
      },
      { msgid: 'm3', origin: 3, msgtype: 'event', event: { event_type: 'enter_session' } }, // 无 external_userid
    ]);
    expect(kfApiService.sendMsgOnEvent).not.toHaveBeenCalled();
    expect(kfApiService.sendText).not.toHaveBeenCalled();
  });

  it('同批多个 enter_session（同顾客）→ 去重只发一次（取首条 code）', async () => {
    const { service, kfApiService } = createService();
    await runSync(service, [
      enterSessionMsg(),
      { ...enterSessionMsg('wo_c1', 'WC2'), msgid: 'msg_enter_2' },
    ]);
    expect(kfApiService.sendMsgOnEvent).toHaveBeenCalledTimes(1);
    expect(kfApiService.sendMsgOnEvent).toHaveBeenCalledWith(
      'WC1',
      expect.stringContaining('我可以帮您'),
    );
  });

  it('会话不存在（首次进入未建档）→ 兜底建档后继续发送（2026-11-20 翻案：此前直接跳过 = 首进永远收不到）', async () => {
    const { service, kfApiService, prisma } = createService({ noSession: true });
    await runSync(service, [enterSessionMsg()]);
    expect(prisma.contact.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { openId: 'wo_c1' } }),
    );
    expect(prisma.conversationSession.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ openKfId: 'wk', sessionKey: 'wk:wo_c1' }),
      }),
    );
    expect(kfApiService.sendMsgOnEvent).toHaveBeenCalledTimes(1);
  });
});
