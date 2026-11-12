import { describe, expect, it, vi } from 'vitest';
import { KfReplyActionsService } from './kf-reply-actions.service';

/**
 * appendKnowledgeReferences 参考合入主回复语义（单条下发，不再补发链接卡片）：
 * - 白名单：LLM 回抄 URL 精确命中本轮条目 sourceUrl 才拼参考块（防编造）
 * - 排版：正文后空行起「📎 参考来源」，每条参考标题一行 + URL 一行，条目间空行
 * - hits 为空（本轮未检索到知识）→ 原样返回
 * - 拼接后超企微 text 2048 字节上限 → 放弃参考保主回复
 */

function makeService(overrides?: {
  settings?: Record<string, string>;
  redisGet?: (key: string) => Promise<string | null>;
  llmReply?: string | Error;
  agentResolved?: Record<string, unknown> | null;
  productDetail?: Record<string, unknown> | null;
  compliant?: boolean;
}) {
  const settingsGet = (key: string) => overrides?.settings?.[key];
  const settings = { get: vi.fn(settingsGet) } as any;
  const redisService = {
    get: vi.fn(overrides?.redisGet ?? (async () => null)),
    set: vi.fn(async () => undefined),
  } as any;
  const kfApiService = {
    sendText: vi.fn(async () => undefined),
    sendMiniProgram: vi.fn(async () => undefined),
    uploadCardCover: vi.fn(async () => 'media-default'),
    uploadCardCoverBuffer: vi.fn(async () => 'media-remote'),
  } as any;
  const llmClient = {
    chat: vi.fn(async () => {
      if (overrides?.llmReply instanceof Error) throw overrides.llmReply;
      return overrides?.llmReply ?? '好的回复文本';
    }),
  } as any;
  const agentResolver = {
    resolve: vi.fn(async () => overrides?.agentResolved ?? null),
  } as any;
  const compliance = {
    check: vi.fn(() =>
      overrides?.compliant === false
        ? { ok: false as const, words: ['第一'] }
        : { ok: true as const },
    ),
  } as any;
  const prisma = {
    product: { findUnique: vi.fn(async () => overrides?.productDetail ?? null) },
    conversationMessage: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async () => undefined),
    },
    conversationSession: { update: vi.fn(async () => undefined) },
  } as any;
  const service = new KfReplyActionsService(
    kfApiService,
    settings,
    prisma,
    redisService,
    {} as any,
    {} as any,
    {} as any,
    llmClient,
    agentResolver,
    compliance,
  );
  return {
    service,
    settings,
    redisService,
    kfApiService,
    llmClient,
    agentResolver,
    compliance,
    prisma,
  };
}

const HITS = [
  {
    nodeType: 'POLICY',
    title: '孕期哺乳期能用吗',
    content: 'c1',
    sourceUrl: 'https://a.example/pregnancy',
    score: 1,
  },
  { nodeType: 'ENTITY', title: '神经酰胺屏障修护霜', content: 'c2', sourceUrl: null, score: 0.8 },
];

describe('KfReplyActionsService.appendKnowledgeReferences', () => {
  it('hits 为空时原样返回', () => {
    const { service } = makeService();
    expect(service.appendKnowledgeReferences('回复内容', [], ['https://x'])).toBe('回复内容');
  });

  it('回抄 URL 命中白名单 → 每条标题独立行 + URL 独立行，条目间空行（≤2 条）', () => {
    const { service } = makeService();
    const hits = [
      {
        nodeType: 'ENTITY',
        title: '防晒乳',
        content: 'c',
        sourceUrl: 'https://a.example/p',
        score: 1,
      },
      { nodeType: 'ENTITY', title: 'B', content: '', sourceUrl: 'https://a.example/b', score: 0.9 },
      { nodeType: 'ENTITY', title: 'C', content: '', sourceUrl: 'https://a.example/c', score: 0.8 },
    ];
    const merged = service.appendKnowledgeReferences('回复', hits, [
      'https://a.example/p',
      'https://a.example/c',
      'https://a.example/b',
    ]);
    expect(merged).toBe(
      '回复\n\n📎 参考来源\n\n《防晒乳》\nhttps://a.example/p\n\n《C》\nhttps://a.example/c',
    );
    // 参考区与正文、条目之间均为空行分隔；标题与 URL 不挤在同一行
    expect(merged).not.toContain('》 https');
  });

  it('条目无 sourceUrl 且无回抄 → 拼来源标注标题（最多 2 条）', () => {
    const { service } = makeService();
    const hits = [
      { nodeType: 'POLICY', title: '孕期哺乳期能用吗', content: 'c1', sourceUrl: null, score: 1 },
      {
        nodeType: 'ENTITY',
        title: '神经酰胺屏障修护霜',
        content: 'c2',
        sourceUrl: null,
        score: 0.8,
      },
      { nodeType: 'RECO', title: '晒后修护组合', content: 'c3', sourceUrl: null, score: 0.7 },
    ];
    // A2-4 新语义：LLM 未挑选（回复不基于知识）→ 不附来源，防工具查询等场景误附不相关条目
    expect(service.appendKnowledgeReferences('回复', hits, [])).toBe('回复');
  });

  it('回抄 URL 不在白名单（编造/改写）→ 拒绝采纳，不附来源', () => {
    const { service } = makeService();
    const hits = [
      {
        nodeType: 'POLICY',
        title: '退换货口径',
        content: 'c',
        sourceUrl: 'https://a.example/p',
        score: 1,
      },
    ];
    expect(service.appendKnowledgeReferences('回复', hits, ['https://evil.example/fake'])).toBe(
      '回复',
    );
  });

  it('拼接后超 2048 字节 → 放弃参考，返回原回复', () => {
    const { service } = makeService();
    const longReply = '长'.repeat(700); // 2100 字节，本身未超限
    expect(
      service.appendKnowledgeReferences(longReply, HITS, ['https://a.example/pregnancy']),
    ).toBe(longReply);
    // 主回复本身可发送（≤2048 字节）且无参考时不受影响
    const shortReply = '短回复';
    expect(
      service.appendKnowledgeReferences(shortReply, HITS, ['https://a.example/pregnancy']),
    ).toBe('短回复\n\n📎 参考来源\n\n《孕期哺乳期能用吗》\nhttps://a.example/pregnancy');
  });
});

/**
 * sendOrderCardForOrder 封面选择：优先首商品主图（与标题取首商品名一致），
 * localhost 系（企微加载不到）/无图回落本地默认封面，下载失败降级不挡发卡。
 */
describe('KfReplyActionsService.sendOrderCardForOrder 封面选择', () => {
  const SERVER = { MINIAPP_APPID: 'wx-app', SERVER_URL: 'https://cdn.example' };

  it('首商品可公网主图 → 下载上传该图作封面', async () => {
    const { service, kfApiService } = makeService({ settings: SERVER });
    const fetchMock = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
    }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      await service.sendOrderCardForOrder('kf1', 'user1', {
        orderNo: 'O1',
        items: [{ product: { name: 'A', coverImage: 'images/a.png' } }],
      });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(fetchMock).toHaveBeenCalledWith('https://cdn.example/images/a.png');
    expect(kfApiService.uploadCardCoverBuffer).toHaveBeenCalled();
    expect(kfApiService.sendMiniProgram).toHaveBeenCalledWith(
      'kf1',
      'user1',
      expect.objectContaining({ thumbMediaId: 'media-remote' }),
    );
  });

  it('首商品 localhost 图（企微加载不到）→ 走本地默认封面，不下载', async () => {
    const { service, kfApiService } = makeService({ settings: SERVER });
    await service.sendOrderCardForOrder('kf1', 'user1', {
      orderNo: 'O1',
      items: [{ product: { name: 'A', coverImage: 'http://localhost:3000/images/a.png' } }],
    });
    expect(kfApiService.uploadCardCoverBuffer).not.toHaveBeenCalled();
    expect(kfApiService.uploadCardCover).toHaveBeenCalled();
    expect(kfApiService.sendMiniProgram).toHaveBeenCalledWith(
      'kf1',
      'user1',
      expect.objectContaining({ thumbMediaId: 'media-default' }),
    );
  });

  it('首商品无图 → 默认封面，不翻次商品图（与标题取首商品口径一致）', async () => {
    const { service, kfApiService } = makeService({ settings: SERVER });
    await service.sendOrderCardForOrder('kf1', 'user1', {
      orderNo: 'O1',
      items: [{ product: { name: 'A' } }, { product: { name: 'B', coverImage: 'images/b.png' } }],
    });
    expect(kfApiService.uploadCardCoverBuffer).not.toHaveBeenCalled();
    expect(kfApiService.uploadCardCover).toHaveBeenCalled();
  });

  it('封面下载失败 → 回落默认封面，发卡不失败', async () => {
    const { service, kfApiService } = makeService({ settings: SERVER });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 404 })),
    );
    try {
      await service.sendOrderCardForOrder('kf1', 'user1', {
        orderNo: 'O1',
        items: [{ product: { name: 'A', coverImage: 'images/a.png' } }],
      });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(kfApiService.uploadCardCoverBuffer).not.toHaveBeenCalled();
    expect(kfApiService.uploadCardCover).toHaveBeenCalled();
    expect(kfApiService.sendMiniProgram).toHaveBeenCalled();
  });
});

/**
 * 升级服务（kf/customer/upgrade_service）：转人工时为客户指定专属专员。
 * 该接口是配置类操作（非消息下发），不受转接后 service_state=2/3 的 send_msg 限制，
 * 因此是「转人工后无法再发富媒体」约束下的正确通道。失败必须不阻断转接。
 */
function makeEscalationHarness(wording = '', settingsMap: Record<string, string> = {}) {
  const kfApiService = {
    sendMsgOnEvent: vi.fn(async () => undefined),
    sendText: vi.fn(async () => undefined),
    upgradeService: vi.fn(async () => undefined),
  } as any;
  const settings = {
    get: vi.fn((k: string) => (k === 'KF_UPGRADE_WORDING' ? wording : settingsMap[k])),
  } as any;
  const prisma = {
    conversationMessage: { create: vi.fn(async () => undefined) },
    conversationSession: { update: vi.fn(async () => undefined) },
    contact: { update: vi.fn(async () => undefined) },
  } as any;
  const escalationRouter = {
    transferToHuman: vi.fn(),
    dispatchHandoff: vi.fn(async () => undefined),
  } as any;
  const service = new KfReplyActionsService(
    kfApiService,
    settings,
    prisma,
    {} as any,
    {} as any,
    escalationRouter,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  // 二维码引导与主链路无关，隔离掉（其自身行为由 kf.route-dispatch.spec.ts 覆盖）
  vi.spyOn(service, 'maybeSendContactCard').mockResolvedValue(undefined);

  const run = async (target: Record<string, unknown>, transOk = true, transState = 3) => {
    escalationRouter.transferToHuman.mockResolvedValue({
      target,
      transOk,
      transState,
      transCode: 'CODE',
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
  };
  const note = () => prisma.conversationMessage.create.mock.calls[0][0].data.internalNote as string;

  return { service, kfApiService, settings, prisma, escalationRouter, run, note };
}

const TARGET_ASSIGNED = {
  servicerUserid: 'xinnix',
  memberUserid: 'xinnix',
  employee: null,
  reason: 'DEFAULT',
  poolFallback: false,
};
const TARGET_NOTIFY = {
  servicerUserid: 'zhang_owner',
  memberUserid: 'zhang_owner',
  employee: { id: 'emp_owner', name: '王顾问', wecomUserid: 'zhang_owner' },
  reason: 'OWNER',
  poolFallback: false,
  mode: 'NOTIFY',
};

const TARGET_POOL = {
  servicerUserid: null,
  memberUserid: 'xinnix',
  employee: null,
  reason: 'POOL',
  poolFallback: true,
};

/**
 * 知会模式（advisor-assignment-plan §3.6）：目标为归属顾问时不转接待——
 * 话术普通 sendText（无 msg_code 依赖）、二维码引导可达、会话/联系人状态不动（AI 继续服务）、
 * 异步派单知会顾问（dispatchHandoff 收 NOTIFY target）。
 */
describe('KfReplyActionsService.escalateAndReply 知会模式（NOTIFY）', () => {
  it('不转接待：话术走普通 sendText（{name} 占位替换），不调 sendMsgOnEvent', async () => {
    const h = makeEscalationHarness();
    await h.run(TARGET_NOTIFY, false, 1);

    expect(h.kfApiService.sendText).toHaveBeenCalledTimes(1);
    const sentText = h.kfApiService.sendText.mock.calls[0][2] as string;
    expect(sentText).toContain('王顾问');
    expect(h.kfApiService.sendMsgOnEvent).not.toHaveBeenCalled();
  });

  it('会话/联系人状态不动（AI 继续服务）：session 仅刷新 lastActiveAt，contact.update 不调', async () => {
    const h = makeEscalationHarness();
    await h.run(TARGET_NOTIFY, false, 1);

    expect(h.prisma.conversationSession.update).toHaveBeenCalledTimes(1);
    const update = h.prisma.conversationSession.update.mock.calls[0][0].data;
    expect(update.state).toBeUndefined(); // 不置 ESCALATED
    expect(update.servicerUserId).toBeUndefined(); // 无转接台账
    expect(update.lastActiveAt).toBeDefined();
    expect(h.prisma.contact.update).not.toHaveBeenCalled();
  });

  it('落库台账带 mode=NOTIFY；升级服务照调；二维码引导指向归属顾问', async () => {
    const h = makeEscalationHarness('你好，我是你的专属服务专员');
    await h.run(TARGET_NOTIFY, false, 1);

    const msg = h.prisma.conversationMessage.create.mock.calls[0][0].data;
    expect(msg.internalNote).toContain('mode=NOTIFY');
    expect(msg.content).toContain('王顾问');
    expect(h.kfApiService.upgradeService).toHaveBeenCalledWith(
      'wk',
      'wo',
      'zhang_owner',
      '你好，我是你的专属服务专员',
    );
    expect(h.service.maybeSendContactCard).toHaveBeenCalledWith(
      'wk',
      'wo',
      expect.anything(),
      'zhang_owner',
    );
  });

  it('配置了 KF_ADVISOR_NOTIFY_REPLY 模板 → 用配置话术替换占位符', async () => {
    const h = makeEscalationHarness('', {
      KF_ADVISOR_NOTIFY_REPLY: '已通知您的专属顾问{name}，请稍候',
    });
    await h.run(TARGET_NOTIFY, false, 1);

    expect(h.kfApiService.sendText).toHaveBeenCalledWith(
      'wk',
      'wo',
      '已通知您的专属顾问王顾问，请稍候',
    );
  });

  it('异步派单知会：dispatchHandoff 收到 NOTIFY target（transOk=false/transState=1）', async () => {
    const h = makeEscalationHarness();
    await h.run(TARGET_NOTIFY, false, 1);

    expect(h.escalationRouter.dispatchHandoff).toHaveBeenCalledTimes(1);
    const ctx = h.escalationRouter.dispatchHandoff.mock.calls[0][0];
    expect(ctx.target.mode).toBe('NOTIFY');
    expect(ctx.target.reason).toBe('OWNER');
    expect(ctx.transOk).toBe(false);
    expect(ctx.transState).toBe(1);
  });

  it('forceTransfer 透传 router：默认 false；合规拦截场景显式 true（分流判定在 router 侧）', async () => {
    const h = makeEscalationHarness();
    await h.run(TARGET_NOTIFY);
    expect(h.escalationRouter.transferToHuman).toHaveBeenCalledWith('wk', 'wo', 'c1', 'AFTERSALE', {
      forceTransfer: false,
      sessionId: 's1',
    });

    // 显式 forceTransfer: true（合规拦截调用形态）——此时 mock 返回 NOTIFY target 也会因
    // 真实 router 分流为 TRANSFER；这里直接断言透传参数
    h.escalationRouter.transferToHuman.mockClear();
    await h.service.escalateAndReply(
      'wk',
      'wo',
      { id: 's1', contactId: 'c1', turnCount: 1, resetAt: null },
      {
        reply: '合规兜底话术',
        reason: '合规拦截',
        routeIntent: 'CONSULT' as any,
        confidence: 0.9,
        forceTransfer: true,
      },
    );
    expect(h.escalationRouter.transferToHuman).toHaveBeenCalledWith('wk', 'wo', 'c1', 'CONSULT', {
      forceTransfer: true,
      sessionId: 's1',
    });
  });
});

const TARGET_RETAIN = {
  servicerUserid: null,
  memberUserid: 'xinnix',
  employee: null,
  reason: 'POOL',
  poolFallback: true,
  mode: 'RETAIN',
};

/**
 * 排队前挽留（RETAIN）：无具体顾问可转且首次触发时不进待接入池——
 * 话术普通 sendText（挽留模板）、会话/联系人状态不动（AI 继续服务）、
 * 不派交接任务、不发二维码；24h 内再次升级由 router 直接真转，不走本分支。
 */
describe('KfReplyActionsService.escalateAndReply 排队挽留（RETAIN）', () => {
  it('不转接待：话术走普通 sendText（内置挽留文案），不调 sendMsgOnEvent', async () => {
    const h = makeEscalationHarness();
    await h.run(TARGET_RETAIN, false, 1);

    expect(h.kfApiService.sendText).toHaveBeenCalledWith(
      'wk',
      'wo',
      expect.stringContaining('再回复一次「转人工」'),
    );
    expect(h.kfApiService.sendMsgOnEvent).not.toHaveBeenCalled();
  });

  it('会话/联系人状态不动：session 仅刷新 lastActiveAt，contact.update 与派单均不调', async () => {
    const h = makeEscalationHarness();
    await h.run(TARGET_RETAIN, false, 1);

    expect(h.prisma.conversationSession.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { lastActiveAt: expect.any(Date) },
    });
    expect(h.prisma.contact.update).not.toHaveBeenCalled();
    expect(h.escalationRouter.dispatchHandoff).not.toHaveBeenCalled();
  });

  it('落库台账带 mode=RETAIN；二维码引导不触发', async () => {
    const h = makeEscalationHarness();
    await h.run(TARGET_RETAIN, false, 1);

    expect(h.note()).toContain('mode=RETAIN');
    const msg = h.prisma.conversationMessage.create.mock.calls[0][0].data;
    expect(msg.escalationReason).toBe('AFTERSALE');
    expect(h.service.maybeSendContactCard).not.toHaveBeenCalled();
  });

  it('配置了 KF_POOL_RETAIN_REPLY → 用配置话术', async () => {
    const h = makeEscalationHarness('', { KF_POOL_RETAIN_REPLY: '客服繁忙，我先为您服务' });
    await h.run(TARGET_RETAIN, false, 1);

    expect(h.kfApiService.sendText).toHaveBeenCalledWith('wk', 'wo', '客服繁忙，我先为您服务');
  });
});

describe('KfReplyActionsService.escalateAndReply 升级服务', () => {
  it('指定顾问 → 调 upgrade_service 并透传推荐语，台账记 upgrade=ok', async () => {
    const h = makeEscalationHarness('你好，我是你的专属服务专员');
    await h.run(TARGET_ASSIGNED);

    expect(h.kfApiService.upgradeService).toHaveBeenCalledWith(
      'wk',
      'wo',
      'xinnix',
      '你好，我是你的专属服务专员',
    );
    expect(h.note()).toContain('upgrade=ok');
  });

  it('POOL（无指定顾问）→ 不调 upgrade_service，台账记 upgrade=skip', async () => {
    const h = makeEscalationHarness();
    await h.run(TARGET_POOL);

    expect(h.kfApiService.upgradeService).not.toHaveBeenCalled();
    expect(h.note()).toContain('upgrade=skip');
  });

  it('upgrade_service 报 95021（未在企微配置）→ 不阻断转接，台账留错误码', async () => {
    const h = makeEscalationHarness();
    h.kfApiService.upgradeService.mockRejectedValue(new Error('95021 not allow to use api'));

    await h.run(TARGET_ASSIGNED);

    expect(h.note()).toContain('upgrade=fail(95021');
    // 转接话术与落库不受影响
    expect(h.kfApiService.sendMsgOnEvent).toHaveBeenCalledWith('CODE', '已为您转人工');
    expect(h.prisma.conversationSession.update).toHaveBeenCalled();
    expect(h.prisma.contact.update).toHaveBeenCalled();
  });
});

/**
 * replyWithProductCard 简介先行：发卡前先推一条 LLM 生成的产品简介（结合产品事实与
 * 对话语境），失败（LLM 未配置/异常/商品缺失）/合规拦截降级 KF_PRODUCT_CARD_GUIDE
 * 固定引导语——简介挂掉绝不阻断发卡链路。简介与卡片两条消息独立落库。
 */
describe('KfReplyActionsService.replyWithProductCard 简介先行', () => {
  const AGENT = {
    apiUrl: 'https://llm.example',
    apiKey: 'sk-x',
    model: 'test-model',
    temperature: 0.5,
    thinkingParam: null,
    llmConfigId: 'lc1',
  };
  const DETAIL = {
    name: '焕颜精华套组',
    category: '护肤',
    shortDescription: '温和焕亮不刺激',
    description: '含精华液与面霜两件套',
    features: ['温和焕亮', '屏障修护', 123], // 故意混入脏元素，应被安全丢弃
    priceFen: 29900,
    billingCycle: 'ONE_TIME',
    trialDays: 7,
  };
  const ROUTE = {
    intent: 'SALES',
    confidence: 0.9,
    product: { id: 'p1', name: '焕颜精华套组', slug: 'essence-set' },
  };
  const SESSION = { id: 's1' };

  it('LLM 简介成功 → 先发简介后发卡，TEXT+MINIPROGRAM 两条落库，状态置 PRODUCT_MATCH', async () => {
    const intro = '这款焕颜精华套组主打温和焕亮，支持 7 天试用，¥299，点击卡片查看详情～';
    const { service, kfApiService, llmClient, prisma } = makeService({
      settings: { MINIAPP_APPID: 'wx-app' },
      agentResolved: AGENT,
      productDetail: DETAIL,
      llmReply: intro,
    });

    await service.replyWithProductCard('kf1', 'user1', SESSION, ROUTE as any, [
      { role: 'user', content: '想改善皮肤暗沉' },
    ]);

    // 简介先行且为 LLM 产物
    expect(kfApiService.sendText).toHaveBeenCalledWith('kf1', 'user1', intro);
    expect(kfApiService.sendMiniProgram).toHaveBeenCalled();
    // LLM 入参带产品事实与对话语境（价格格式化、脏元素丢弃、对话注入）
    const userContent = llmClient.chat.mock.calls[0][0].userContent as string;
    expect(userContent).toContain('焕颜精华套组');
    expect(userContent).toContain('¥299，支持 7 天试用');
    expect(userContent).toContain('屏障修护');
    expect(userContent).not.toContain('123');
    expect(userContent).toContain('想改善皮肤暗沉');
    // 落库两条：TEXT（简介）+ MINIPROGRAM（卡）
    const creates = prisma.conversationMessage.create.mock.calls.map((c: any) => c[0].data);
    expect(creates).toHaveLength(2);
    expect(creates[0].type).toBe('TEXT');
    expect(creates[0].content).toBe(intro);
    expect(creates[1].type).toBe('MINIPROGRAM');
    // 状态收敛照旧
    expect(prisma.conversationSession.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ state: 'PRODUCT_MATCH' }),
      }),
    );
  });

  it('LLM 未配置（agentResolved null）→ 降级 KF_PRODUCT_CARD_GUIDE，发卡不阻断', async () => {
    const { service, kfApiService, llmClient } = makeService({
      settings: { MINIAPP_APPID: 'wx-app', KF_PRODUCT_CARD_GUIDE: '兜底引导语' },
    });
    await service.replyWithProductCard('kf1', 'user1', SESSION, ROUTE as any);
    expect(llmClient.chat).not.toHaveBeenCalled();
    expect(kfApiService.sendText).toHaveBeenCalledWith('kf1', 'user1', '兜底引导语');
    expect(kfApiService.sendMiniProgram).toHaveBeenCalled();
  });

  it('LLM 异常 → 降级固定引导语（默认话术），发卡照常', async () => {
    const { service, kfApiService } = makeService({
      settings: { MINIAPP_APPID: 'wx-app' },
      agentResolved: AGENT,
      productDetail: DETAIL,
      llmReply: new Error('llm down'),
    });
    await service.replyWithProductCard('kf1', 'user1', SESSION, ROUTE as any);
    expect(kfApiService.sendText).toHaveBeenCalledWith(
      'kf1',
      'user1',
      '为您找到了匹配的商品，点击卡片即可查看详情～',
    );
    expect(kfApiService.sendMiniProgram).toHaveBeenCalled();
  });

  it('简介命中合规拦截 → 降级固定引导语，不发出违规文案', async () => {
    const { service, kfApiService } = makeService({
      settings: { MINIAPP_APPID: 'wx-app', KF_PRODUCT_CARD_GUIDE: '兜底引导语' },
      agentResolved: AGENT,
      productDetail: DETAIL,
      llmReply: '全网第一的焕颜精华',
      compliant: false,
    });
    await service.replyWithProductCard('kf1', 'user1', SESSION, ROUTE as any);
    expect(kfApiService.sendText).toHaveBeenCalledWith('kf1', 'user1', '兜底引导语');
    expect(kfApiService.sendMiniProgram).toHaveBeenCalled();
  });

  it('商品详情查不到 → 降级固定引导语', async () => {
    const { service, kfApiService, llmClient } = makeService({
      settings: { MINIAPP_APPID: 'wx-app', KF_PRODUCT_CARD_GUIDE: '兜底引导语' },
      agentResolved: AGENT,
      productDetail: null,
      llmReply: '不应被采纳',
    });
    await service.replyWithProductCard('kf1', 'user1', SESSION, ROUTE as any);
    expect(llmClient.chat).not.toHaveBeenCalled();
    expect(kfApiService.sendText).toHaveBeenCalledWith('kf1', 'user1', '兜底引导语');
  });
});
