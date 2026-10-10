import { afterEach, describe, expect, it, vi } from 'vitest';
import { WechatKfService } from './kf.service';

/**
 * 进会话欢迎语（enter_session 事件）语义：
 * - 事件触发 → sendText 能力介绍 + 哨兵落库（internalNote='enter_session_welcome'）
 * - session 口径幂等（哨兵已存在不重发）；every 口径（默认）重发
 * - 人工接待中跳过；开关关闭全跳过；发送失败不炸 sync；同批去重；其他事件不触发
 */

const SESSION = { id: 'session1', contactId: 'contact1', resetAt: null as Date | null };

function createService(
  opts: {
    existingWelcome?: boolean;
    settingsMap?: Record<string, string>;
    serviceState?: number;
    stateQueryError?: Error;
    sendTextError?: Error;
    noSession?: boolean;
  } = {},
) {
  const prisma = {
    conversationSession: {
      findUnique: vi.fn().mockResolvedValue(opts.noSession ? null : { ...SESSION }),
    },
    conversationMessage: {
      findFirst: vi.fn().mockResolvedValue(opts.existingWelcome ? { id: 'sent' } : null),
      create: vi.fn().mockResolvedValue({}),
    },
  };
  const kfApiService = {
    getKfServiceState: opts.stateQueryError
      ? vi.fn().mockRejectedValue(opts.stateQueryError)
      : vi.fn().mockResolvedValue({ service_state: opts.serviceState ?? 1 }),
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
    null as any, // orderService
    null as any, // contactWayService
    null as any, // knowledge
    null as any, // kfIntentService
    null as any, // escalationRouter
    null as any, // kfAgentService
    null as any, // customerProfileService
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { service, kfApiService, prisma, settings };
}

function enterSessionMsg(externalUserid = 'wo_c1') {
  return {
    msgid: 'msg_enter',
    origin: 3,
    msgtype: 'event',
    external_userid: externalUserid,
    event: { event_type: 'enter_session' },
  };
}

async function runSync(service: WechatKfService, msgs: any[], openKfId = 'wk') {
  await (service as any).syncWelcomeOnEnterSession(openKfId, msgs);
}

describe('syncWelcomeOnEnterSession', () => {
  afterEach(() => vi.restoreAllMocks());

  it('enter_session 事件 → 发送默认欢迎语 + 哨兵落库（internalNote=enter_session_welcome）', async () => {
    const { service, kfApiService, prisma } = createService();
    await runSync(service, [enterSessionMsg()]);

    expect(kfApiService.sendText).toHaveBeenCalledWith(
      'wk',
      'wo_c1',
      expect.stringContaining('我可以帮您'),
    );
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
    expect(kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo_c1', '自定义欢迎语');
  });

  it('every 口径（默认，MODE 未设）→ 哨兵已存在也重发', async () => {
    const { service, kfApiService } = createService({ existingWelcome: true });
    await runSync(service, [enterSessionMsg()]);
    expect(kfApiService.sendText).toHaveBeenCalledTimes(1);
  });

  it('session 口径 → 哨兵已存在不重发；无哨兵才发', async () => {
    const first = createService({
      settingsMap: { KF_ENTER_WELCOME_MODE: 'session' },
    });
    await runSync(first.service, [enterSessionMsg()]);
    expect(first.kfApiService.sendText).toHaveBeenCalledTimes(1);

    const second = createService({
      existingWelcome: true,
      settingsMap: { KF_ENTER_WELCOME_MODE: 'session' },
    });
    await runSync(second.service, [enterSessionMsg()]);
    expect(second.kfApiService.sendText).not.toHaveBeenCalled();
  });

  it('人工接待中（service_state=3）→ 跳过', async () => {
    const { service, kfApiService } = createService({ serviceState: 3 });
    await runSync(service, [enterSessionMsg()]);
    expect(kfApiService.sendText).not.toHaveBeenCalled();
  });

  it('接待状态查询失败 → 按可发处理，不跳过', async () => {
    const { service, kfApiService } = createService({ stateQueryError: new Error('api down') });
    await runSync(service, [enterSessionMsg()]);
    expect(kfApiService.sendText).toHaveBeenCalledTimes(1);
  });

  it('sendText 失败 → 不炸 sync（resolve 收敛），哨兵不落库', async () => {
    const { service, prisma } = createService({ sendTextError: new Error('48h 窗口外') });
    await expect(runSync(service, [enterSessionMsg()])).resolves.toBeUndefined();
    expect(prisma.conversationMessage.create).not.toHaveBeenCalled();
  });

  it('KF_ENTER_WELCOME_ENABLED=false → 全跳过（不查会话不查状态）', async () => {
    const { service, kfApiService, prisma } = createService({
      settingsMap: { KF_ENTER_WELCOME_ENABLED: 'false' },
    });
    await runSync(service, [enterSessionMsg()]);
    expect(kfApiService.sendText).not.toHaveBeenCalled();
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
    expect(kfApiService.sendText).not.toHaveBeenCalled();
  });

  it('同批多个 enter_session（同顾客）→ 去重只发一次', async () => {
    const { service, kfApiService } = createService();
    await runSync(service, [enterSessionMsg(), { ...enterSessionMsg(), msgid: 'msg_enter_2' }]);
    expect(kfApiService.sendText).toHaveBeenCalledTimes(1);
  });

  it('会话不存在 → 跳过（事件未建档的防御）', async () => {
    const { service, kfApiService } = createService({ noSession: true });
    await runSync(service, [enterSessionMsg()]);
    expect(kfApiService.sendText).not.toHaveBeenCalled();
  });
});
