import { afterEach, describe, expect, it, vi } from 'vitest';
import { WechatKfService } from './kf.service';
import { KfReplyActionsService } from './kf-reply-actions.service';
import { KfMediaUnderstandService, KfMediaProcessItem } from './kf-media-understand.service';
import { KfMediaAssetService, KfMediaExpiredError } from './kf-media-asset.service';

/**
 * P1 媒体理解层（docs/dev/kf-media-handling-plan.md §5/§7/§8，spec item 56）：
 * - 四层幂等：CAS PENDING→DOWNLOADING 抢占 / 计费 SETNX / mediaText 仅空写回填 / kfMsgId 唯一（落库层，此处覆盖 CAS 与 SETNX）
 * - 双配额（会话/全局 INCR）超限 → SKIPPED；空转写 trim<2 → FAILED（陷阱 7 空串幻觉）
 * - EXPIRED 终态（40007）；video/file 恒 DOWNLOADED 无推理；白名单外 SKIPPED 恒落盘
 * - 补触发三态：全 UNDERSTOOD / 混合终态 → 跑 AI；全失败系 → FALLBACK 引导（SETNX 防重，陷阱 1/6）
 * - 总闸默认关（灰度红线：合并≠开启）
 */

const ITEM = (over: Partial<KfMediaProcessItem> = {}): KfMediaProcessItem => ({
  kfMsgId: 'kfmsg_1',
  type: 'VOICE',
  mediaId: 'media_1',
  openKfId: 'wk',
  externalUserId: 'wo',
  ...over,
});

/** 理解管线直构（全部依赖 mock） */
function createUnderstand(
  opts: {
    settingsMap?: Record<string, string | undefined>;
    row?: Partial<{ id: string; mediaStatus: string | null; mediaText: string | null }>;
    casCount?: number;
    asrText?: string | Error;
    visionDescription?: string | Error;
    assetResult?: { buffer: Buffer; mimeType: string; mediaAssetUrl: string | null };
    assetError?: Error;
    redisIncr?: number[];
    billedResult?: boolean;
  } = {},
) {
  const row = {
    id: 'row_1',
    mediaStatus: 'PENDING',
    mediaText: null as string | null,
    sessionId: 'session1',
    ...opts.row,
  };
  const prisma = {
    conversationMessage: {
      findFirst: vi.fn().mockResolvedValue(row),
      updateMany: vi.fn().mockResolvedValue({ count: opts.casCount ?? 1 }),
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const incrQueue = [...(opts.redisIncr ?? [1, 1])];
  const redisClient = {
    incr: vi.fn(async () => incrQueue.shift() ?? 999),
    expire: vi.fn(async () => 1),
  };
  const redisService = {
    isAvailable: () => true,
    setIfAbsent: vi.fn().mockResolvedValue(opts.billedResult ?? true),
    getClient: vi.fn(() => redisClient),
    get: vi.fn().mockResolvedValue(null),
    del: vi.fn().mockResolvedValue(undefined),
    set: vi.fn().mockResolvedValue(undefined),
  };
  const settingsMap: Record<string, string | undefined> = {
    KF_MEDIA_UNDERSTAND_ENABLED: 'true',
    KF_MEDIA_UNDERSTAND_TYPES: 'image,voice',
    KF_MEDIA_QUOTA_SESSION_DAILY: '10',
    KF_MEDIA_QUOTA_GLOBAL_DAILY: '500',
    ...opts.settingsMap,
  };
  const settings = { get: vi.fn((k: string) => settingsMap[k]) };
  const llm = {
    transcribeAudio:
      opts.asrText instanceof Error
        ? vi.fn().mockRejectedValue(opts.asrText)
        : vi.fn().mockResolvedValue(opts.asrText ?? '顾客想要查询面霜的物流'),
  };
  const vision = {
    extract:
      opts.visionDescription instanceof Error
        ? vi.fn().mockRejectedValue(opts.visionDescription)
        : vi
            .fn()
            .mockResolvedValue({
              data: { description: opts.visionDescription ?? '一瓶面霜' },
              attempts: 1,
              ms: 5,
            }),
  };
  const asrConfig = {
    resolve: vi.fn().mockResolvedValue({
      apiUrl: 'https://asr.example.com/v1',
      apiKey: 'k',
      model: 'qwen3-asr-flash',
      llmConfigId: 'cfg_1',
    }),
  };
  const asset = {
    downloadAndStore:
      opts.assetError instanceof Error
        ? vi.fn().mockRejectedValue(opts.assetError)
        : vi
            .fn()
            .mockResolvedValue(
              opts.assetResult ?? {
                buffer: Buffer.from('amr-bytes'),
                mimeType: 'audio/amr',
                mediaAssetUrl: 'assets/kf/202612/kf-voice-1.amr',
              },
            ),
    persistAssetUrl: vi.fn().mockResolvedValue(undefined),
  };
  const service = new KfMediaUnderstandService(
    prisma as any,
    settings as any,
    redisService as any,
    llm as any,
    asrConfig as any,
    vision as any,
    asset as any,
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return {
    service,
    prisma,
    settings,
    llm,
    vision,
    asrConfig,
    asset,
    redisService,
    redisClient,
  };
}

const run = (svc: KfMediaUnderstandService, items = [ITEM()]) => {
  const notices: any[] = [];
  return svc
    .processNewMessages(items, (n) => notices.push(n))
    .then(() => {
      return { notices, calls: { prisma: svc['prisma'] as any } };
    });
};

describe('P1 媒体理解管线（幂等/配额/终态/写回）', () => {
  afterEach(() => vi.restoreAllMocks());

  it('CAS 抢占失败（count=0）→ 全流程跳过：不下载不推理不写终态（并发/重跑不双跑）', async () => {
    const { service, asset, llm } = createUnderstand({ casCount: 0 });
    const { notices } = await run(service);
    expect(asset.downloadAndStore).not.toHaveBeenCalled();
    expect(llm.transcribeAudio).not.toHaveBeenCalled();
    expect(notices).toEqual([]);
    expect((service['prisma'] as any).conversationMessage.update).not.toHaveBeenCalled();
  });

  it('成功转写 → 仅空写回填 mediaText（where mediaText:null）+ UNDERSTOOD + 补触发通知', async () => {
    const { service, prisma } = createUnderstand();
    const { notices } = await run(service);
    expect(prisma.conversationMessage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'row_1', mediaText: null }),
        data: expect.objectContaining({ mediaText: '顾客想要查询面霜的物流' }),
      }),
    );
    expect(prisma.conversationMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { mediaStatus: 'UNDERSTOOD' } }),
    );
    expect(notices).toEqual([
      expect.objectContaining({ openKfId: 'wk', externalUserId: 'wo', kfMsgId: 'kfmsg_1' }),
    ]);
  });

  it('空转写（trim 后 <2 字符）→ FAILED 且不回填空串（陷阱 7：空占位进 LLM 会幻觉补答）', async () => {
    for (const text of [' ', '好', '　']) {
      const { service, prisma } = createUnderstand({ asrText: text });
      const { notices } = await run(service);
      expect(prisma.conversationMessage.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { mediaStatus: 'FAILED' } }),
      );
      expect(notices).toHaveLength(1);
      const writeMany = (prisma.conversationMessage.updateMany as any).mock.calls.find(
        (c: any[]) => c[0].data?.mediaText !== undefined,
      );
      expect(writeMany).toBeUndefined();
    }
  });

  it('40007 素材过期 → EXPIRED 终态（永不重试）+ 补触发通知，不落盘不推理', async () => {
    const { service, prisma, asset, llm } = createUnderstand({
      assetError: new KfMediaExpiredError(),
    });
    const { notices } = await run(service);
    expect(prisma.conversationMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { mediaStatus: 'EXPIRED' } }),
    );
    expect(asset.persistAssetUrl).not.toHaveBeenCalled();
    expect(llm.transcribeAudio).not.toHaveBeenCalled();
    expect(notices).toHaveLength(1);
  });

  it('下载失败（非过期）→ FAILED 终态 + 补触发通知', async () => {
    const { service, prisma } = createUnderstand({ assetError: new Error('60020 网络错误') });
    const { notices } = await run(service);
    expect(prisma.conversationMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { mediaStatus: 'FAILED' } }),
    );
    expect(notices).toHaveLength(1);
  });

  it('会话日配额超限（INCR > 10）→ SKIPPED：下载落盘但无推理（ACK 照发防无限等待）', async () => {
    const { service, prisma, llm, vision } = createUnderstand({ redisIncr: [11, 1] });
    const { notices } = await run(service);
    expect(prisma.conversationMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { mediaStatus: 'SKIPPED' } }),
    );
    expect(llm.transcribeAudio).not.toHaveBeenCalled();
    expect(vision.extract).not.toHaveBeenCalled();
    expect(notices).toHaveLength(1);
  });

  it('全局日熔断（INCR > 500）→ SKIPPED；Redis 不可用 → 配额跳过照常理解', async () => {
    const over = createUnderstand({ redisIncr: [1, 501] });
    const { notices: n1 } = await run(over.service);
    expect(n1).toHaveLength(1);
    expect((over.service['prisma'] as any).conversationMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { mediaStatus: 'SKIPPED' } }),
    );

    const noRedis = createUnderstand();
    (noRedis.redisService.getClient as any).mockReturnValue(null);
    await run(noRedis.service);
    expect(noRedis.llm.transcribeAudio).toHaveBeenCalledTimes(1);
  });

  it('billed SETNX 命中（已计费）→ 不重复推理；行已有 mediaText → UNDERSTOOD 收敛（陷阱 3 双计费防护）', async () => {
    const rerun = createUnderstand({
      billedResult: false,
      row: { mediaText: '已有转写' },
    });
    const { notices } = await run(rerun.service);
    expect(rerun.llm.transcribeAudio).not.toHaveBeenCalled();
    expect((rerun.service['prisma'] as any).conversationMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { mediaStatus: 'UNDERSTOOD' } }),
    );
    expect(notices).toHaveLength(1);

    const noText = createUnderstand({ billedResult: false });
    const { notices: n2 } = await run(noText.service);
    expect((noText.service['prisma'] as any).conversationMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { mediaStatus: 'FAILED' } }),
    );
    expect(noText.llm.transcribeAudio).not.toHaveBeenCalled();
    expect(n2).toHaveLength(1);
  });

  it('video/file → 仅落盘停 DOWNLOADED：无推理、不补触发（DOWNLOADED 属非理解终态，纯媒体批照常 ACK）', async () => {
    for (const type of ['VIDEO', 'FILE'] as const) {
      const { service, prisma, llm, vision } = createUnderstand();
      const { notices } = await run(service, [ITEM({ type })]);
      expect(prisma.conversationMessage.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { mediaStatus: 'DOWNLOADED' } }),
      );
      expect(llm.transcribeAudio).not.toHaveBeenCalled();
      expect(vision.extract).not.toHaveBeenCalled();
      expect(notices).toEqual([]);
    }
  });

  it('白名单外（UNDERSTAND_TYPES=voice 时 IMAGE）→ 恒落盘无推理 SKIPPED', async () => {
    const { service, prisma, vision } = createUnderstand({
      settingsMap: { KF_MEDIA_UNDERSTAND_TYPES: 'voice' },
    });
    const { notices } = await run(service, [ITEM({ type: 'IMAGE' })]);
    expect(vision.extract).not.toHaveBeenCalled();
    expect(prisma.conversationMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { mediaStatus: 'SKIPPED' } }),
    );
    expect(notices).toHaveLength(1);
  });

  it('图片走 VLM（kf_media_vision 场景），语音走 ASR（kf_asr trace + format amr）', async () => {
    const voice = createUnderstand();
    await run(voice.service);
    expect(voice.llm.transcribeAudio.mock.calls[0][0].format).toBe('amr');
    expect(voice.llm.transcribeAudio.mock.calls[0][0].trace.sceneKey).toBe('kf_asr');
    expect(voice.llm.transcribeAudio.mock.calls[0][0].trace.llmConfigId).toBe('cfg_1');
    expect(voice.vision.extract).not.toHaveBeenCalled();

    const image = createUnderstand();
    await run(image.service, [ITEM({ type: 'IMAGE' })]);
    expect(image.vision.extract.mock.calls[0][0].sceneKey).toBe('kf_media_vision');
    expect(image.vision.extract.mock.calls[0][0].image.dataUri).toContain(
      'data:image/jpeg;base64,',
    );
    expect(image.llm.transcribeAudio).not.toHaveBeenCalled();
  });

  it('ASR 未配置（resolve null）→ FAILED 走引导链路不崩不重试风暴', async () => {
    const { service, prisma } = createUnderstand();
    (service['asrConfig'] as any).resolve = vi.fn().mockResolvedValue(null);
    const { notices } = await run(service);
    expect(prisma.conversationMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { mediaStatus: 'FAILED' } }),
    );
    expect(notices).toHaveLength(1);
  });

  it('总闸默认关（settings 未配即关）；PENDING 置位仅媒体类型', () => {
    expect(KfMediaUnderstandService.isUnderstandEnabled({ get: () => undefined } as any)).toBe(
      false,
    );
    expect(KfMediaUnderstandService.isUnderstandEnabled({ get: () => 'true' } as any)).toBe(true);
    expect(KfMediaUnderstandService.isUnderstandEnabled({ get: () => '1' } as any)).toBe(false);
    expect(KfMediaUnderstandService.pendingStatusFor('IMAGE', true)).toBe('PENDING');
    expect(KfMediaUnderstandService.pendingStatusFor('TEXT', true)).toBeNull();
    // 关闸期落 null（不进管线，开关后开只覆盖新消息）
    expect(KfMediaUnderstandService.pendingStatusFor('IMAGE', false)).toBeNull();
  });
});

// ─── 三态批次判定 ③（decideMediaAck 终态分流）────────────────────

const SESSION = {
  id: 'session1',
  contactId: 'contact1',
  sessionKey: 'wk:wo',
  state: 'GREETING',
  intentLevel: 'UNKNOWN',
  turnCount: 1,
  resetAt: null as Date | null,
};

const NORMAL_LLM = {
  reply: '好的，收到',
  newState: 'NEEDS_DISCOVERY',
  intentLevel: 'LOW',
  sendPaymentLink: false,
  escalateToHuman: false,
  confidence: 0.9,
};

const now = Date.now();
const ts = (agoMs: number) => new Date(now - agoMs);

function row(partial: {
  role: 'user' | 'assistant';
  type: string;
  origin: 'CUSTOMER' | 'SERVICER';
  sendTime: Date;
  servicerUserId?: string | null;
  internalNote?: string | null;
  kfMsgId?: string | null;
  mediaStatus?: string | null;
}) {
  return {
    servicerUserId: null,
    internalNote: null,
    kfMsgId: 'kfmsg_1',
    mediaStatus: null,
    ...partial,
  };
}

const ANCHOR = row({
  role: 'assistant',
  type: 'TEXT',
  origin: 'SERVICER',
  sendTime: ts(3_600_000),
  kfMsgId: null,
});

function createKfService(
  opts: {
    batchRows?: any[];
    historyRows?: any[];
    setIfAbsentResult?: boolean;
    sendTextReject?: Error;
  } = {},
) {
  const prisma = {
    conversationSession: {
      findUnique: vi.fn().mockResolvedValue({ ...SESSION }),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    conversationMessage: {
      findMany: vi.fn((args: any) =>
        Promise.resolve(args.where.type ? (opts.historyRows ?? []) : (opts.batchRows ?? [])),
      ),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
    },
    contact: {
      update: vi.fn().mockResolvedValue({}),
      findUnique: vi.fn().mockResolvedValue({ id: 'contact1' }),
    },
  };
  const kfApiService = {
    getKfServiceState: vi.fn().mockResolvedValue({ service_state: 1 }),
    transKfServiceState: vi.fn().mockResolvedValue({}),
    sendText: opts.sendTextReject
      ? vi.fn().mockRejectedValue(opts.sendTextReject)
      : vi.fn().mockResolvedValue({ errcode: 0, msgid: 'MSG_FALLBACK_1' }),
    humanServicerUserid: undefined,
  };
  const settingsMap: Record<string, string | undefined> = {
    LLM_MAX_HISTORY_MESSAGES: '20',
    KF_ESCALATE_TURN_THRESHOLD: '20',
    KF_TOOLS_ENABLED: 'false',
    KF_HUMAN_IDLE_RECLAIM_MINUTES: '10',
  };
  const settings = { get: vi.fn((key: string) => settingsMap[key]) };
  const salesLlmService = {
    generateReply: vi.fn().mockResolvedValue(NORMAL_LLM),
    validateTransition: vi.fn((_c: string, s: string) => s),
    getFallbackResponse: vi.fn(),
  };
  const kfIntentService = {
    classify: vi.fn().mockResolvedValue({ intent: 'CONSULT', confidence: 0.8 }),
  };
  const knowledge = { retrieve: vi.fn().mockResolvedValue([]), formatForPrompt: vi.fn(() => '') };
  const escalationRouter = {
    transferToHuman: vi.fn().mockResolvedValue({ target: null, transOk: false }),
    dispatchHandoff: vi.fn().mockResolvedValue(undefined),
  };
  const replyActions = new KfReplyActionsService(
    kfApiService as any,
    settings as any,
    prisma as any,
    { get: vi.fn().mockResolvedValue(null), del: vi.fn().mockResolvedValue(undefined) } as any,
    null as any,
    escalationRouter as any,
    { createOrder: vi.fn() } as any,
    {} as any,
    {} as any,
    {} as any,
  );
  (replyActions as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const complianceStub = {
    isEnabled: () => true,
    fallbackReply: () => '合规兜底话术',
    check: () => ({ ok: true }) as const,
  };
  const redisService = {
    getClient: vi.fn(() => null),
    get: vi.fn().mockResolvedValue(null),
    del: vi.fn().mockResolvedValue(undefined),
    set: vi.fn().mockResolvedValue(undefined),
    setIfAbsent: vi.fn().mockResolvedValue(opts.setIfAbsentResult ?? true),
  };
  const service = new WechatKfService(
    kfApiService as any,
    settings as any,
    prisma as any,
    redisService as any,
    salesLlmService as any,
    knowledge as any,
    kfIntentService as any,
    null as any, // kfAgentService
    null as any, // customerProfileService
    { formatForPrompt: vi.fn(() => '') } as any, // contactMemory
    { buildMemorySection: async () => undefined } as any, // userServiceProfile
    replyActions as any,
    null as any, // kfQueryFixService
    complianceStub as any,
    { emit: vi.fn(async () => null) } as any, // eventService
    { applyMerge: vi.fn(async () => null), syncKfBatchUnionId: vi.fn(async () => 0) } as any,
    // mediaUnderstand / engine 缺省（@Optional）——退化路径即本 describe 验证对象
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return {
    service,
    kfApiService,
    prisma,
    salesLlmService,
    kfIntentService,
    settings,
    redisService,
  };
}

const runAuto = (svc: WechatKfService) => svc['executeAutoReply']('wk', 'wo');

describe('P1 三态批次判定 ③（理解终态分流，decideMediaAck）', () => {
  afterEach(() => vi.restoreAllMocks());

  it('全 UNDERSTOOD → 无 ACK，跑 AI 内容化回复（转写已可见）', async () => {
    const { service, kfApiService, kfIntentService } = createKfService({
      batchRows: [
        row({
          role: 'user',
          type: 'VOICE',
          origin: 'CUSTOMER',
          sendTime: ts(5_000),
          mediaStatus: 'UNDERSTOOD',
        }),
        ANCHOR,
      ],
      historyRows: [
        {
          role: 'user',
          type: 'VOICE',
          content: '{"media_id":"m1"}',
          mediaText: '想查物流',
          sendTime: ts(5_000),
        },
      ],
    });
    await runAuto(service);
    expect(kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo', '好的，收到'); // AI 回复，非 ACK
    expect(kfIntentService.classify).toHaveBeenCalledTimes(1);
  });

  it('全 FAILED → FALLBACK 引导话术 + SETNX 防重 + 落库 media_ack:fallback（防 ACK 承诺后无限等待）', async () => {
    const { service, kfApiService, prisma, redisService, salesLlmService } = createKfService({
      batchRows: [
        row({
          role: 'user',
          type: 'VOICE',
          origin: 'CUSTOMER',
          sendTime: ts(5_000),
          mediaStatus: 'FAILED',
        }),
        ANCHOR,
      ],
    });
    await runAuto(service);
    expect(redisService.setIfAbsent).toHaveBeenCalledWith(
      'kf:media:fallback:kfmsg_1',
      1,
      4 * 24 * 3600 * 1000,
    );
    expect(kfApiService.sendText).toHaveBeenCalledWith(
      'wk',
      'wo',
      expect.stringContaining('打字描述'),
    );
    expect(prisma.conversationMessage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ internalNote: 'media_ack:fallback' }),
      }),
    );
    expect(salesLlmService.generateReply).not.toHaveBeenCalled();
  });

  it('全 SKIPPED（配额超限）→ FALLBACK；EXPIRED 同走失败系分支', async () => {
    for (const status of ['SKIPPED', 'EXPIRED']) {
      const { service, kfApiService, salesLlmService } = createKfService({
        batchRows: [
          row({
            role: 'user',
            type: 'IMAGE',
            origin: 'CUSTOMER',
            sendTime: ts(5_000),
            mediaStatus: status,
          }),
          ANCHOR,
        ],
      });
      await runAuto(service);
      expect(kfApiService.sendText).toHaveBeenCalledWith(
        'wk',
        'wo',
        expect.stringContaining('打字描述'),
      );
      expect(salesLlmService.generateReply).not.toHaveBeenCalled();
    }
  });

  it('混合终态（UNDERSTOOD+FAILED）→ 跑 AI（成功带转写失败占位），不发 FALLBACK', async () => {
    const { service, kfApiService, kfIntentService } = createKfService({
      batchRows: [
        row({
          role: 'user',
          type: 'VOICE',
          origin: 'CUSTOMER',
          sendTime: ts(4_000),
          kfMsgId: 'kfmsg_2',
          mediaStatus: 'UNDERSTOOD',
        }),
        row({
          role: 'user',
          type: 'IMAGE',
          origin: 'CUSTOMER',
          sendTime: ts(5_000),
          mediaStatus: 'FAILED',
        }),
        ANCHOR,
      ],
      historyRows: [
        {
          role: 'user',
          type: 'VOICE',
          content: '{"media_id":"m1"}',
          mediaText: '想查物流',
          sendTime: ts(4_000),
        },
        { role: 'user', type: 'IMAGE', content: '{"media_id":"m2"}', sendTime: ts(5_000) },
      ],
    });
    await runAuto(service);
    expect(kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo', '好的，收到');
    expect(kfIntentService.classify).toHaveBeenCalledTimes(1);
  });

  it('SETNX 失败（FALLBACK 已发过）→ 收敛不重发（补触发重入幂等）', async () => {
    const { service, kfApiService, prisma, redisService } = createKfService({
      setIfAbsentResult: false,
      batchRows: [
        row({
          role: 'user',
          type: 'VOICE',
          origin: 'CUSTOMER',
          sendTime: ts(5_000),
          mediaStatus: 'FAILED',
        }),
        ANCHOR,
      ],
    });
    await runAuto(service);
    expect(redisService.setIfAbsent).toHaveBeenCalledTimes(1);
    expect(kfApiService.sendText).not.toHaveBeenCalled();
    expect(prisma.conversationMessage.create).not.toHaveBeenCalled();
  });

  it('存在非终态行（PENDING/DOWNLOADED/null）→ 恒走 ② ACK（P0 退化正确）；ACK 行 media_ack:fallback 不重置批次边界（陷阱 1）', async () => {
    for (const status of ['PENDING', 'DOWNLOADING', 'DOWNLOADED', null]) {
      const { service, kfApiService, salesLlmService } = createKfService({
        batchRows: [
          row({
            role: 'user',
            type: 'IMAGE',
            origin: 'CUSTOMER',
            sendTime: ts(5_000),
            mediaStatus: status,
          }),
          ANCHOR,
        ],
      });
      await runAuto(service);
      expect(kfApiService.sendText).toHaveBeenCalledWith(
        'wk',
        'wo',
        expect.stringContaining('收到您的图片'),
      );
      expect(salesLlmService.generateReply).not.toHaveBeenCalled();
    }

    // media_ack:fallback 落库后的批次口径：FALLBACK 行被排除（不重置边界），同批媒体仍可被判定
    const { service: svc2, kfApiService: api2 } = createKfService({
      batchRows: [
        row({
          role: 'user',
          type: 'IMAGE',
          origin: 'CUSTOMER',
          sendTime: ts(5_000),
          mediaStatus: 'FAILED',
        }),
        row({
          role: 'assistant',
          type: 'TEXT',
          origin: 'SERVICER',
          sendTime: ts(3_000),
          internalNote: 'media_ack:fallback',
          kfMsgId: 'MSG_FALLBACK_1',
        }),
        ANCHOR,
      ],
      setIfAbsentResult: true,
    });
    await runAuto(svc2);
    // FALLBACK 行在批次内被排除 → 批次仍含 FAILED 媒体行 → 再次补发（此处 SETNX 新 kfMsgId 会通过）
    expect(api2.sendText).toHaveBeenCalledWith('wk', 'wo', expect.stringContaining('打字描述'));
  });

  it('理解快于防抖：无 ACK 直接全 UNDERSTOOD → 单条 AI 回复（小图秒回场景，无 ACK 无补发）', async () => {
    const { service, kfApiService, prisma } = createKfService({
      batchRows: [
        row({
          role: 'user',
          type: 'IMAGE',
          origin: 'CUSTOMER',
          sendTime: ts(2_000),
          kfMsgId: 'kfmsg_fast',
          mediaStatus: 'UNDERSTOOD',
        }),
        ANCHOR,
      ],
      historyRows: [
        {
          role: 'user',
          type: 'IMAGE',
          content: '{"media_id":"m1"}',
          mediaText: '一瓶面霜',
          sendTime: ts(2_000),
        },
      ],
    });
    await runAuto(service);
    expect(prisma.conversationMessage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ content: '好的，收到', internalNote: null }),
      }),
    );
    // 历史里媒体行以转写注入（describeKfMessage P1 升级）
    expect(kfApiService.sendText).toHaveBeenCalledTimes(1);
  });
});
