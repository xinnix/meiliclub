import { describe, expect, it, vi, afterEach } from 'vitest';
import { KfReplyActionsService } from './kf-reply-actions.service';

/**
 * 活码引导（触点归一 B3）：欢迎语/升级挽留话术带门店活码。
 * - 活码解析链：Contact 归属销售（ownerEmployeeId）→ Employee 配对门店（StoreStaff）
 *   → 门店 ACTIVE LiveCode qrUrl → settings 全局默认（KF_GUIDE_LIVECODE_URL）→ null（纯文本）
 * - 引导句过合规红线（compliance.check 命中 → null，调用方降级纯话术）
 * - image 卡走普通 send_msg（48h 窗口内可达；send_msg_on_event 仅支持文本/菜单，
 *   官方 path/95122）；下载/上传/发送失败返回 false 不炸调用链
 * - 开关 KF_GUIDE_LIVECODE_ENABLED=false → 现行为（不解析不发图）
 * - RETAIN 分支：文本送达后才追加 image；文本失败不尝试 image；图行落库 retain_livecode_guide
 */

const QR_URL = 'https://work.weixin.qq.com/qr/lc-test.png';
const GUIDE_TEXT = '添加您的专属美容师企业微信，测肤报告解读、专属福利不遗漏哦～';

function makeService(opts: { compliant?: boolean } = {}) {
  const kfApiService = {
    sendText: vi.fn(async () => undefined),
    sendMsgOnEvent: vi.fn(async () => undefined),
    sendKfMessage: vi.fn(async () => ({ msgid: 'img_1' })),
    uploadKfTempImage: vi.fn(async () => 'media_livecode'),
    upgradeService: vi.fn(async () => undefined),
  } as any;
  const settings = { get: vi.fn(() => undefined) } as any;
  const prisma = {
    contact: {
      findUnique: vi.fn(async () => null),
      update: vi.fn(async () => undefined),
    },
    storeStaff: { findFirst: vi.fn(async () => null) },
    liveCode: { findFirst: vi.fn(async () => null) },
    conversationMessage: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async () => undefined),
    },
    conversationSession: { update: vi.fn(async () => undefined) },
  } as any;
  const redisService = { get: vi.fn(async () => null), set: vi.fn(async () => undefined) } as any;
  const escalationRouter = {
    transferToHuman: vi.fn(),
    dispatchHandoff: vi.fn(async () => undefined),
  } as any;
  const compliance = {
    check: vi.fn(() =>
      opts.compliant === false ? { ok: false as const, words: ['第一'] } : { ok: true as const },
    ),
  } as any;
  const service = new KfReplyActionsService(
    kfApiService,
    settings,
    prisma,
    redisService,
    {} as any, // contactWayService（活码引导不触达成员码解析）
    escalationRouter,
    {} as any, // orderService
    {} as any, // llmClient
    {} as any, // agentResolver
    compliance,
  );
  vi.spyOn(service, 'maybeSendContactCard').mockResolvedValue(undefined);
  return { service, kfApiService, settings, prisma, escalationRouter, compliance, redisService };
}

function makeRetainTarget() {
  return {
    servicerUserid: null,
    memberUserid: 'xinnix',
    employee: null,
    reason: 'POOL',
    poolFallback: true,
    mode: 'RETAIN',
  };
}

async function runRetain(service: KfReplyActionsService, escalationRouter: any) {
  escalationRouter.transferToHuman.mockResolvedValue({
    target: makeRetainTarget(),
    transOk: false,
    transState: 1,
    transCode: undefined,
  });
  await service.escalateAndReply(
    'wk',
    'wo',
    { id: 's1', contactId: 'c1', turnCount: 1, resetAt: null },
    {
      reply: '已为您转人工',
      reason: 'AFTERSALE',
      routeIntent: 'AFTERSALE' as any,
      confidence: 0.9,
    },
  );
}

describe('resolveGuideLiveCodeUrl 活码解析链', () => {
  afterEach(() => vi.restoreAllMocks());

  it('归属销售 → 配对门店 → 门店 ACTIVE 活码 qrUrl（① 级命中，不落全局默认）', async () => {
    const { service, prisma, settings } = makeService();
    prisma.contact.findUnique.mockResolvedValue({ ownerEmployeeId: 'emp_1' });
    prisma.storeStaff.findFirst.mockResolvedValue({ store: { liveCodeId: 'lc_1' } });
    prisma.liveCode.findFirst.mockResolvedValue({ qrUrl: QR_URL });
    settings.get.mockImplementation((k: string) =>
      k === 'KF_GUIDE_LIVECODE_URL' ? 'https://fallback.example/qr.png' : undefined,
    );

    await expect(service.resolveGuideLiveCodeUrl('c1')).resolves.toBe(QR_URL);
    expect(prisma.storeStaff.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ employeeId: 'emp_1', isActive: true }),
      }),
    );
    expect(prisma.liveCode.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'lc_1', status: 'ACTIVE' }),
      }),
    );
    expect(settings.get).not.toHaveBeenCalledWith('KF_GUIDE_LIVECODE_URL');
  });

  it('门店活码缺 qrUrl（scene=1 形态）/门店无绑定 → settings 全局默认兜底', async () => {
    const { service, prisma, settings } = makeService();
    settings.get.mockImplementation((k: string) =>
      k === 'KF_GUIDE_LIVECODE_URL' ? '  https://fallback.example/qr.png  ' : undefined,
    );

    // 门店行存在但 liveCode.findFirst 无 ACTIVE+qrUrl 行
    prisma.contact.findUnique.mockResolvedValue({ ownerEmployeeId: 'emp_1' });
    prisma.storeStaff.findFirst.mockResolvedValue({ store: { liveCodeId: 'lc_1' } });
    await expect(service.resolveGuideLiveCodeUrl('c1')).resolves.toBe(
      'https://fallback.example/qr.png',
    );
    expect(settings.get).toHaveBeenCalledWith('KF_GUIDE_LIVECODE_URL');

    // 无归属销售 → 直接全局默认
    prisma.contact.findUnique.mockResolvedValue({ ownerEmployeeId: null });
    await expect(service.resolveGuideLiveCodeUrl('c1')).resolves.toBe(
      'https://fallback.example/qr.png',
    );
  });

  it('解析链任何异常（prisma 无该 delegate 等）不 throw → 降级全局默认，再无则 null', async () => {
    const { service, prisma, settings } = makeService();
    settings.get.mockImplementation((k: string) =>
      k === 'KF_GUIDE_LIVECODE_URL' ? 'https://fallback.example/qr.png' : undefined,
    );
    prisma.contact.findUnique.mockRejectedValue(new Error('db down'));
    await expect(service.resolveGuideLiveCodeUrl('c1')).resolves.toBe(
      'https://fallback.example/qr.png',
    );

    settings.get.mockImplementation(() => undefined);
    await expect(service.resolveGuideLiveCodeUrl('c1')).resolves.toBeNull();
  });
});

describe('resolveGuideText 引导句合规', () => {
  it('默认文案合规通过；compliance 拦截 → null（调用方降级纯话术）', () => {
    const ok = makeService();
    expect(ok.service.resolveGuideText()).toBe(GUIDE_TEXT);

    const blocked = makeService({ compliant: false });
    expect(blocked.service.resolveGuideText()).toBeNull();
  });

  it('平台参数 KF_GUIDE_LIVECODE_TEXT 覆盖内置默认', () => {
    const { service, settings } = makeService();
    settings.get.mockImplementation((k: string) =>
      k === 'KF_GUIDE_LIVECODE_TEXT' ? '加美容师领新人礼' : undefined,
    );
    expect(service.resolveGuideText()).toBe('加美容师领新人礼');
  });
});

describe('sendGuideLivecodeImage image 卡发送', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('下载 → 上传临时素材 → send_msg image（media_id），成功返回 true', async () => {
    const { service, kfApiService } = makeService();
    const fetchMock = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
    }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(service.sendGuideLivecodeImage('wk', 'wo', QR_URL)).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(QR_URL);
    expect(kfApiService.uploadKfTempImage).toHaveBeenCalled();
    expect(kfApiService.sendKfMessage).toHaveBeenCalledWith({
      touser: 'wo',
      open_kfid: 'wk',
      msgtype: 'image',
      image: { media_id: 'media_livecode' },
    });
  });

  it('下载/上传失败 → 返回 false 不 throw（调用链不炸）', async () => {
    const { service, kfApiService } = makeService();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 404 })),
    );
    await expect(service.sendGuideLivecodeImage('wk', 'wo', QR_URL)).resolves.toBe(false);
    expect(kfApiService.sendKfMessage).not.toHaveBeenCalled();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })),
    );
    (kfApiService.uploadKfTempImage as any).mockRejectedValue(new Error('44001 empty media'));
    await expect(service.sendGuideLivecodeImage('wk', 'wo', QR_URL)).resolves.toBe(false);
  });

  it('media_id 按 URL 哈希走 Redis 缓存（第二次不重新下载）', async () => {
    const { service, kfApiService, redisService } = makeService();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })),
    );
    await service.sendGuideLivecodeImage('wk', 'wo', QR_URL);
    redisService.get.mockResolvedValue('media_cached');
    await service.sendGuideLivecodeImage('wk', 'wo', QR_URL);
    expect(kfApiService.uploadKfTempImage).toHaveBeenCalledTimes(1);
    expect(kfApiService.sendKfMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ image: { media_id: 'media_cached' } }),
    );
  });
});

describe('escalateAndReply 排队挽留（RETAIN）× 活码引导', () => {
  afterEach(() => vi.restoreAllMocks());

  it('有活码 → 挽留话术附引导句发送 + image 卡追加 + IMAGE 行落库', async () => {
    const h = makeService();
    vi.spyOn(h.service, 'resolveGuideLiveCodeUrl').mockResolvedValue(QR_URL);
    vi.spyOn(h.service, 'sendGuideLivecodeImage').mockResolvedValue(true);

    await runRetain(h.service, h.escalationRouter);

    const sentText = h.kfApiService.sendText.mock.calls[0][2] as string;
    expect(sentText).toContain('再回复一次「转人工」');
    expect(sentText).toContain('添加您的专属美容师');
    expect(h.service.sendGuideLivecodeImage).toHaveBeenCalledWith('wk', 'wo', QR_URL);
    const imageRow = h.prisma.conversationMessage.create.mock.calls[0][0].data;
    expect(imageRow).toMatchObject({ type: 'IMAGE', internalNote: 'retain_livecode_guide' });
    // TEXT 台账行 content 与实发一致（含引导句）
    const textRow = h.prisma.conversationMessage.create.mock.calls[1][0].data;
    expect(textRow.type).toBe('TEXT');
    expect(textRow.content).toBe(sentText);
  });

  it('无活码（解析 null）→ 纯挽留话术现行为，不发 image 不落图行', async () => {
    const h = makeService();
    vi.spyOn(h.service, 'resolveGuideLiveCodeUrl').mockResolvedValue(null);
    vi.spyOn(h.service, 'sendGuideLivecodeImage').mockResolvedValue(true);

    await runRetain(h.service, h.escalationRouter);

    expect(h.kfApiService.sendText).toHaveBeenCalledWith(
      'wk',
      'wo',
      expect.not.stringContaining('添加您的专属美容师'),
    );
    expect(h.service.sendGuideLivecodeImage).not.toHaveBeenCalled();
    expect(h.prisma.conversationMessage.create).toHaveBeenCalledTimes(1);
  });

  it('开关 KF_GUIDE_LIVECODE_ENABLED=false → 不解析活码，现行为', async () => {
    const h = makeService();
    h.settings.get.mockImplementation((k: string) =>
      k === 'KF_GUIDE_LIVECODE_ENABLED' ? 'false' : undefined,
    );
    const resolveSpy = vi.spyOn(h.service, 'resolveGuideLiveCodeUrl').mockResolvedValue(QR_URL);
    vi.spyOn(h.service, 'sendGuideLivecodeImage').mockResolvedValue(true);

    await runRetain(h.service, h.escalationRouter);

    expect(resolveSpy).not.toHaveBeenCalled();
    expect(h.service.sendGuideLivecodeImage).not.toHaveBeenCalled();
    expect(h.kfApiService.sendText).toHaveBeenCalledWith(
      'wk',
      'wo',
      expect.not.stringContaining('添加您的专属美容师'),
    );
  });

  it('image 卡发送失败 → 不炸（挽留话术已送达），不落图行', async () => {
    const h = makeService();
    vi.spyOn(h.service, 'resolveGuideLiveCodeUrl').mockResolvedValue(QR_URL);
    vi.spyOn(h.service, 'sendGuideLivecodeImage').mockResolvedValue(false);

    await expect(runRetain(h.service, h.escalationRouter)).resolves.toBeUndefined();

    expect(h.service.sendGuideLivecodeImage).toHaveBeenCalled();
    expect(h.prisma.conversationMessage.create).toHaveBeenCalledTimes(1);
    expect(h.prisma.conversationMessage.create.mock.calls[0][0].data.type).toBe('TEXT');
  });

  it('文本话术发送失败 → 不尝试 image（通道不可达），台账照落', async () => {
    const h = makeService();
    vi.spyOn(h.service, 'resolveGuideLiveCodeUrl').mockResolvedValue(QR_URL);
    const imageSpy = vi.spyOn(h.service, 'sendGuideLivecodeImage').mockResolvedValue(false);
    h.kfApiService.sendText.mockRejectedValue(new Error('session status invalid'));

    await expect(runRetain(h.service, h.escalationRouter)).resolves.toBeUndefined();

    expect(imageSpy).not.toHaveBeenCalled();
    expect(h.prisma.conversationMessage.create).toHaveBeenCalledTimes(1);
    expect(h.prisma.conversationSession.update).toHaveBeenCalled();
  });
});
