import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContentStyleTextConfig } from '@meiliclub/shared';
import { ContentTaskService, assertTransition, buildStyleSection } from './content-task.service';

/**
 * ContentTask 单测（F10 P2 验收）：
 * - 状态机迁移合法性
 * - content_copy 出参 .catch() 兜底（非法输出 → FAILED + failReason）
 * - content_topics 空记忆不炸；公域 channel 注入 ContactMemory 被硬拒
 * - 分发闸门：超频率上限被拒 / 时段外被拒 / 合规命中拦截 / AI 标识校验
 * - 转草稿：只建 MomentDraft 草稿（生成 ≠ 下发）
 * - 风格模板（F10 增强）：文风段注入 / 生成快照 / 未选模板零回归 / 单页重写不漂移
 */

function buildTask(overrides: Record<string, unknown> = {}) {
  return {
    id: 't1',
    title: '新品上新',
    channel: 'WECOM_MOMENT',
    contentType: 'COPY',
    status: 'DRAFT',
    brief: '推广新款精华',
    productId: null,
    output: null,
    assetIds: [],
    assigneeId: null,
    publishRef: null,
    failReason: null,
    deletedAt: null,
    ...overrides,
  };
}

/** 排除当前时刻的可发时段窗（保证时段闸门确定性拦截，不受测试运行时间影响） */
function windowExcludingNow(): string {
  const now = new Date();
  const cur = now.getHours() * 60 + now.getMinutes();
  const fmt = (m: number) =>
    `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return `${fmt((cur + 1) % 1440)}-${fmt((cur + 2) % 1440)}`;
}

function createService(
  overrides: { task?: Record<string, unknown>; settings?: Record<string, string> } = {},
) {
  const task = buildTask(overrides.task);
  const prisma = {
    contentTask: {
      findFirst: vi.fn().mockResolvedValue(task),
      create: vi.fn().mockImplementation(({ data }) => data),
      update: vi.fn().mockImplementation(({ data }) => Promise.resolve({ ...task, ...data })),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    contactMemory: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    momentDraft: {
      count: vi.fn().mockResolvedValue(0),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    contentAsset: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    contentStyleTemplate: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    product: { findUnique: vi.fn().mockResolvedValue(null) },
    employee: { findUnique: vi.fn().mockResolvedValue(null) },
  };
  const agentResolver = {
    resolve: vi.fn().mockResolvedValue({
      sceneKey: 'content_copy',
      enabled: true,
      apiUrl: 'https://llm.example.com',
      apiKey: 'sk-test',
      model: 'test-model',
      llmConfigId: null,
      temperature: null,
      thinkingParam: null,
      personaPrompt: undefined,
      profile: null,
      source: 'global',
    }),
  };
  const knowledgeService = {
    retrieve: vi.fn().mockResolvedValue([]),
    formatForPrompt: vi.fn().mockReturnValue(''),
  };
  const industryContext = { getSection: vi.fn().mockReturnValue(null) };
  const llmClient = { chatJson: vi.fn().mockResolvedValue('{}') };
  const settings = {
    get: (key: string) => overrides.settings?.[key],
  };
  const compliance = {
    check: vi.fn().mockReturnValue({ ok: true }),
    checkWords: vi.fn().mockReturnValue({ ok: true }),
  };
  const momentDraftService = { createDraft: vi.fn().mockResolvedValue({ id: 'draft-1' }) };
  const wecomApi = {
    getAccessToken: vi.fn().mockResolvedValue('token'),
    sendMessage: vi.fn().mockResolvedValue({ errcode: 0 }),
  };

  const service = new ContentTaskService(
    prisma as any,
    agentResolver as any,
    knowledgeService as any,
    industryContext as any,
    llmClient as any,
    settings as any,
    compliance as any,
    momentDraftService as any,
    wecomApi as any,
  );
  return {
    service,
    prisma,
    agentResolver,
    llmClient,
    compliance,
    momentDraftService,
    settings,
    wecomApi,
  };
}

// ============================================
// 状态机
// ============================================

describe('ContentTask 状态机迁移合法性', () => {
  it('合法迁移全通过', () => {
    expect(assertTransition('DRAFT', 'GENERATING')).toBe(true);
    expect(assertTransition('GENERATING', 'READY')).toBe(true);
    expect(assertTransition('GENERATING', 'FAILED')).toBe(true);
    expect(assertTransition('READY', 'GENERATING')).toBe(true);
    expect(assertTransition('READY', 'DISTRIBUTING')).toBe(true);
    expect(assertTransition('DISTRIBUTING', 'DISTRIBUTED')).toBe(true);
    expect(assertTransition('DISTRIBUTING', 'READY')).toBe(true);
    expect(assertTransition('FAILED', 'GENERATING')).toBe(true);
  });

  it('非法迁移全拒绝（终态不可出；跳步不可；DISTRIBUTED 不可回退）', () => {
    expect(assertTransition('DRAFT', 'READY')).toBe(false);
    expect(assertTransition('DRAFT', 'DISTRIBUTING')).toBe(false);
    expect(assertTransition('READY', 'DISTRIBUTED')).toBe(false);
    expect(assertTransition('DISTRIBUTED', 'READY')).toBe(false);
    expect(assertTransition('DISTRIBUTED', 'GENERATING')).toBe(false);
    expect(assertTransition('EXPORTED', 'GENERATING')).toBe(false);
    expect(assertTransition('UNKNOWN', 'READY')).toBe(false);
  });
});

// ============================================
// content_copy 文案生成
// ============================================

describe('ContentTaskService.generateCopy', () => {
  let ctx: ReturnType<typeof createService>;
  beforeEach(() => {
    ctx = createService();
  });

  it('LLM 未配置：改状态前快速失败（不进 GENERATING）', async () => {
    ctx.agentResolver.resolve.mockResolvedValue({ apiUrl: undefined, apiKey: undefined });
    await expect(ctx.service.generateCopy('t1', 'a1')).rejects.toMatchObject({
      errorCode: 'LLM_NOT_CONFIGURED',
    });
    expect(ctx.prisma.contentTask.updateMany).not.toHaveBeenCalled();
  });

  it('生成成功 → READY + output 带 AI 标识 + compliance.ok', async () => {
    ctx.llmClient.chatJson.mockResolvedValue(
      JSON.stringify({
        variants: ['版本一', '版本二'],
        hashtags: ['#上新'],
        imageHint: '白底产品图',
      }),
    );
    const updated: any = await ctx.service.generateCopy('t1', 'a1');
    expect(updated.status).toBe('READY');
    expect(updated.output.aiGenerated).toBe(true);
    expect(updated.output.disclaimer).toContain('人工智能');
    expect(updated.compliance.ok).toBe(true);
    expect(updated.failReason).toBeNull();
  });

  it('出参非法（.catch 收敛后 variants 为空）→ FAILED + 可读 failReason', async () => {
    ctx.llmClient.chatJson.mockResolvedValue('不是 JSON');
    await expect(ctx.service.generateCopy('t1', 'a1')).rejects.toMatchObject({
      errorCode: 'CONTENT_COPY_GENERATE_FAILED',
    });
    const calls = ctx.prisma.contentTask.update.mock.calls;
    const update = calls[calls.length - 1][0];
    expect(update.data.status).toBe('FAILED');
    expect(update.data.failReason).toBeTruthy();
  });

  it('合规命中 → FAILED + compliance 记录命中词 + 产物留存 + 抛拦截错误', async () => {
    ctx.llmClient.chatJson.mockResolvedValue(
      JSON.stringify({ variants: ['全网最好的精华'], hashtags: [] }),
    );
    ctx.compliance.checkWords.mockReturnValue({ ok: false, words: ['最好'] });
    await expect(ctx.service.generateCopy('t1', 'a1')).rejects.toMatchObject({
      errorCode: 'CONTENT_COMPLIANCE_BLOCKED',
    });
    const calls = ctx.prisma.contentTask.update.mock.calls;
    const update = calls[calls.length - 1][0];
    expect(update.data.status).toBe('FAILED');
    expect(update.data.compliance.ok).toBe(false);
    expect(update.data.compliance.words).toEqual(['最好']);
    expect(update.data.output.variants).toEqual(['全网最好的精华']);
    expect(update.data.failReason).toContain('最好');
  });

  it('合规开关关闭（CONTENT_COMPLIANCE_ENABLED=false）→ 不校验直接 READY', async () => {
    const off = createService({ settings: { CONTENT_COMPLIANCE_ENABLED: 'false' } });
    off.llmClient.chatJson.mockResolvedValue(
      JSON.stringify({ variants: ['含禁用词最好'], hashtags: [] }),
    );
    const updated = await off.service.generateCopy('t1', 'a1');
    expect(updated.status).toBe('READY');
    expect(off.compliance.checkWords).not.toHaveBeenCalled();
  });

  it('并发双击：CAS 抢占失败 → 抛锁冲突（不重复生成）', async () => {
    ctx.prisma.contentTask.updateMany.mockResolvedValue({ count: 0 });
    await expect(ctx.service.generateCopy('t1', 'a1')).rejects.toMatchObject({
      errorCode: 'CONTENT_TASK_LOCKED',
    });
    expect(ctx.llmClient.chatJson).not.toHaveBeenCalled();
  });

  it('重新生成：CAS 抢占清 compliance（旧拦截记录不与新 failReason 残留叠加双 Alert）', async () => {
    ctx.llmClient.chatJson.mockResolvedValue(
      JSON.stringify({ variants: ['安全文案'], hashtags: [] }),
    );
    await ctx.service.generateCopy('t1', 'a1');
    const claim = ctx.prisma.contentTask.updateMany.mock.calls[0][0];
    expect(claim.where.status.in).toEqual(['DRAFT', 'READY', 'FAILED']);
    expect(claim.data.failReason).toBeNull();
    expect(claim.data.compliance).toBeDefined(); // Prisma.DbNull（Json 列置 NULL）
  });

  it('非合规生成失败 → FAILED 落库时同样清 compliance（拦截记录只属于当次校验）', async () => {
    ctx.llmClient.chatJson.mockRejectedValue(new Error('LLM API error: 500'));
    await expect(ctx.service.generateCopy('t1', 'a1')).rejects.toMatchObject({
      errorCode: 'CONTENT_COPY_GENERATE_FAILED',
    });
    const update = ctx.prisma.contentTask.update.mock.calls[0][0];
    expect(update.data.status).toBe('FAILED');
    expect(update.data.compliance).toBeDefined(); // Prisma.DbNull
  });

  it('LLM 偶发畸形 JSON → 自动重试一次成功（2026-10-21 实测 position 414 语法错）', async () => {
    ctx.llmClient.chatJson
      .mockResolvedValueOnce('{"variants":["坏') // 畸形 JSON（截断语法错）
      .mockResolvedValueOnce(JSON.stringify({ variants: ['重试后好文案'], hashtags: [] }));
    const updated: any = await ctx.service.generateCopy('t1', 'a1');
    expect(updated.status).toBe('READY');
    expect(ctx.llmClient.chatJson).toHaveBeenCalledTimes(2);
    expect(updated.output.variants).toEqual(['重试后好文案']);
  });

  it('两次都失败（畸形 JSON/空产物）→ FAILED + 可读 failReason 含解析错误', async () => {
    ctx.llmClient.chatJson.mockResolvedValueOnce('{"a":').mockResolvedValueOnce('{"a":');
    await expect(ctx.service.generateCopy('t1', 'a1')).rejects.toMatchObject({
      errorCode: 'CONTENT_COPY_GENERATE_FAILED',
    });
    expect(ctx.llmClient.chatJson).toHaveBeenCalledTimes(2);
    const update = ctx.prisma.contentTask.update.mock.calls[0][0];
    expect(update.data.status).toBe('FAILED');
    expect(update.data.failReason).toBeTruthy();
  });
});

// ============================================
// content_topics 记忆驱动选题
// ============================================

describe('ContentTaskService.generateTopics', () => {
  it('公域 channel 硬拒（不查记忆表、不调 LLM）', async () => {
    const { service, prisma, agentResolver } = createService();
    for (const channel of ['XIAOHONGSHU', 'DOUYIN', 'GENERIC'] as const) {
      await expect(service.generateTopics(channel)).rejects.toMatchObject({
        errorCode: 'CONTENT_MEMORY_CHANNEL_FORBIDDEN',
      });
    }
    expect(prisma.contactMemory.findMany).not.toHaveBeenCalled();
    expect(agentResolver.resolve).not.toHaveBeenCalled();
  });

  it('空记忆 → 返回空数组不炸（不调 LLM）', async () => {
    const { service, prisma, llmClient } = createService();
    prisma.contactMemory.findMany.mockResolvedValue([]);
    const topics = await service.generateTopics('WECOM_MOMENT');
    expect(topics).toEqual([]);
    expect(llmClient.chatJson).not.toHaveBeenCalled();
  });

  it('出参解析失败 → 返回空数组不炸（对齐契约：thinking 吃满 maxTokens 致 content 空的已知坑）', async () => {
    const { service, prisma, llmClient } = createService();
    prisma.contactMemory.findMany.mockResolvedValue([
      { id: 'aaaaaaaa123456', type: 'TABOO', subject: '酒精', content: '对酒精过敏' },
    ]);
    llmClient.chatJson.mockResolvedValue(''); // content 为空，JSON.parse 会抛
    const topics = await service.generateTopics('WECOM_MOMENT');
    expect(topics).toEqual([]);
  });

  it('私域聚合 → 调 LLM 并解析选题（含证据短 ID）', async () => {
    const { service, prisma, llmClient } = createService();
    prisma.contactMemory.findMany.mockResolvedValue([
      { id: 'aaaaaaaa123456', type: 'TABOO', subject: '酒精', content: '对酒精过敏' },
      { id: 'bbbbbbbb223456', type: 'TABOO', subject: '酒精', content: '敏感肌避酒精' },
      { id: 'cccccccc323456', type: 'PREFERENCE', subject: '香型', content: '喜欢无香型' },
    ]);
    llmClient.chatJson.mockResolvedValue(
      JSON.stringify({
        topics: [
          { topic: '无香配方为什么更安全', angle: '回应香精敏感人群', evidence: ['323456'] },
        ],
      }),
    );
    const topics = await service.generateTopics('WECOM_MOMENT');
    expect(llmClient.chatJson).toHaveBeenCalledTimes(1);
    expect(topics).toEqual([
      { topic: '无香配方为什么更安全', angle: '回应香精敏感人群', evidence: ['323456'] },
    ]);
    // prompt 中注入了聚合统计（禁忌组 + 计数 + 证据短 ID），无个体可识别字段
    const prompt = llmClient.chatJson.mock.calls[0][0].messages[0].content as string;
    expect(prompt).toContain('酒精');
    expect(prompt).toContain('2 位客户涉及');
    expect(prompt).toContain('123456');
  });
});

// ============================================
// 分发闸门 + 转朋友圈草稿
// ============================================

describe('ContentTaskService.sendToMoment', () => {
  const readyOutput = {
    variants: ['安全版本文案', '第二版'],
    hashtags: ['上新'],
    aiGenerated: true,
    disclaimer: '内容由人工智能（AI）生成，仅供参考',
  };

  function readyCtx(overrides: Record<string, unknown> = {}) {
    return createService({
      task: { status: 'READY', output: readyOutput, ...overrides },
    });
  }

  it('happy path：只建 MomentDraft 草稿（不调企微）+ 先 CAS 占位再回填 publishRef', async () => {
    const ctx = readyCtx({ assetIds: ['a1'] });
    ctx.prisma.contentAsset.findMany.mockResolvedValue([{ assetUrl: 'images/assets/x.png' }]);
    const draft = await ctx.service.sendToMoment('t1', { variantIndex: 0 }, 'a1');

    expect(ctx.momentDraftService.createDraft).toHaveBeenCalledTimes(1);
    const draftData = ctx.momentDraftService.createDraft.mock.calls[0][0];
    expect(draftData.content).toBe('安全版本文案');
    expect(draftData.images).toEqual(['images/assets/x.png']);

    // 先 CAS 占位（READY → DISTRIBUTING，无回执），建草稿成功后才回填 publishRef
    const claim = ctx.prisma.contentTask.updateMany.mock.calls[0][0];
    expect(claim.where.status).toBe('READY');
    expect(claim.data.status).toBe('DISTRIBUTING');
    expect(claim.data.publishRef).toBeUndefined();
    const fill = ctx.prisma.contentTask.updateMany.mock.calls[1][0];
    expect(fill.data.publishRef).toEqual({ momentDraftId: 'draft-1' });
    expect(draft.id).toBe('draft-1');
  });

  it('并发双击：CAS 占位失败 → 抛锁冲突且不创建草稿（先占位后建草稿，败者不产生孤儿草稿）', async () => {
    const ctx = readyCtx();
    ctx.prisma.contentTask.updateMany.mockResolvedValue({ count: 0 });
    await expect(ctx.service.sendToMoment('t1', { variantIndex: 0 })).rejects.toMatchObject({
      errorCode: 'CONTENT_TASK_LOCKED',
    });
    expect(ctx.momentDraftService.createDraft).not.toHaveBeenCalled();
  });

  it('建草稿失败 → 自愈回 READY（清占位，允许重试）', async () => {
    const ctx = readyCtx();
    ctx.momentDraftService.createDraft.mockRejectedValue(new Error('db down'));
    await expect(ctx.service.sendToMoment('t1', { variantIndex: 0 })).rejects.toThrow('db down');
    const calls = ctx.prisma.contentTask.updateMany.mock.calls;
    const heal = calls[calls.length - 1][0];
    expect(heal.where.status).toBe('DISTRIBUTING');
    expect(heal.data.status).toBe('READY');
  });

  it('派单员工未绑企微 userid → 拒（不静默回退全员发表）', async () => {
    const ctx = readyCtx({ assigneeId: 'emp-1' });
    ctx.prisma.employee.findUnique.mockResolvedValue({ wecomUserid: null });
    await expect(ctx.service.sendToMoment('t1', { variantIndex: 0 })).rejects.toMatchObject({
      errorCode: 'CONTENT_ASSIGNEE_NOT_BOUND',
    });
    expect(ctx.momentDraftService.createDraft).not.toHaveBeenCalled();
  });

  it('非 READY 状态拒绝', async () => {
    const ctx = readyCtx({ status: 'DRAFT' });
    await expect(ctx.service.sendToMoment('t1', { variantIndex: 0 })).rejects.toMatchObject({
      errorCode: 'CONTENT_TASK_LOCKED',
    });
    expect(ctx.momentDraftService.createDraft).not.toHaveBeenCalled();
  });

  it('产物缺 AI 标识 → 拒（下发链校验）', async () => {
    const ctx = readyCtx({ output: { ...readyOutput, aiGenerated: undefined } });
    await expect(ctx.service.sendToMoment('t1', { variantIndex: 0 })).rejects.toMatchObject({
      errorCode: 'CONTENT_AI_LABEL_MISSING',
    });
  });

  it('所选版本合规命中 → 拒且不建草稿', async () => {
    const ctx = readyCtx();
    ctx.compliance.checkWords.mockReturnValue({ ok: false, words: ['最好'] });
    await expect(ctx.service.sendToMoment('t1', { variantIndex: 0 })).rejects.toMatchObject({
      errorCode: 'CONTENT_COMPLIANCE_BLOCKED',
    });
    expect(ctx.momentDraftService.createDraft).not.toHaveBeenCalled();
  });

  it('非 WECOM_MOMENT 通道拒绝', async () => {
    const ctx = readyCtx({ channel: 'XIAOHONGSHU' });
    await expect(ctx.service.sendToMoment('t1', { variantIndex: 0 })).rejects.toMatchObject({
      errorCode: 'CONTENT_TASK_CHANNEL_MISMATCH',
    });
  });

  it('闸门开启 + 超频率上限 → 拒（AUTHORIZATION 频率约束的群体化落地）', async () => {
    const ctx = readyCtx();
    ctx.settings.get = (key: string) =>
      ({
        CONTENT_MOMENT_GATE_ENABLED: 'true',
        CONTENT_MOMENT_ALLOWED_HOURS: '00:00-24:00', // 时段全放行，隔离出频率判定
        CONTENT_MOMENT_FREQ_DAILY: '3',
      })[key];
    ctx.prisma.momentDraft.count.mockResolvedValue(3);
    await expect(ctx.service.sendToMoment('t1', { variantIndex: 0 })).rejects.toMatchObject({
      errorCode: 'CONTENT_MOMENT_GATE_FREQ',
    });
    expect(ctx.momentDraftService.createDraft).not.toHaveBeenCalled();
  });

  it('闸门开启 + 时段外 → 拒', async () => {
    const ctx = readyCtx();
    ctx.settings.get = (key: string) =>
      ({ CONTENT_MOMENT_GATE_ENABLED: 'true', CONTENT_MOMENT_ALLOWED_HOURS: windowExcludingNow() })[
        key
      ];
    await expect(ctx.service.sendToMoment('t1', { variantIndex: 0 })).rejects.toMatchObject({
      errorCode: 'CONTENT_MOMENT_GATE_TIME',
    });
  });

  it('闸门关闭（默认）→ 不查频率直接放行（宽松可关）', async () => {
    const ctx = readyCtx();
    await ctx.service.sendToMoment('t1', { variantIndex: 0 });
    expect(ctx.prisma.momentDraft.count).not.toHaveBeenCalled();
  });
});

// ============================================
// 分发状态同步（拉取草稿状态推进任务）
// ============================================

describe('ContentTaskService.syncDistribution', () => {
  it('草稿 TASK_CREATED → DISTRIBUTED + 回填 momentId', async () => {
    const ctx = createService({
      task: { status: 'DISTRIBUTING', publishRef: { momentDraftId: 'draft-1' } },
    });
    ctx.prisma.momentDraft.findUnique.mockResolvedValue({
      id: 'draft-1',
      status: 'TASK_CREATED',
      momentId: 'mom_123',
      deletedAt: null,
    });
    const updated = await ctx.service.syncDistribution('t1');
    expect(updated.status).toBe('DISTRIBUTED');
    expect(updated.publishRef).toEqual({ momentDraftId: 'draft-1', momentId: 'mom_123' });
  });

  it('草稿被删 → 自愈回 READY 并清回执（允许重转）', async () => {
    const ctx = createService({
      task: { status: 'DISTRIBUTING', publishRef: { momentDraftId: 'draft-1' } },
    });
    ctx.prisma.momentDraft.findUnique.mockResolvedValue({ id: 'draft-1', deletedAt: new Date() });
    const updated = await ctx.service.syncDistribution('t1');
    expect(updated.status).toBe('READY');
    expect(updated.publishRef).toBeNull();
  });

  it('DISTRIBUTING 但无回执（占位后建草稿链路中断的崩溃残留）→ 自愈回 READY', async () => {
    const ctx = createService({ task: { status: 'DISTRIBUTING', publishRef: null } });
    const updated = await ctx.service.syncDistribution('t1');
    expect(updated.status).toBe('READY');
    expect(ctx.prisma.momentDraft.findUnique).not.toHaveBeenCalled();
  });

  it('非 DISTRIBUTING 状态原样返回', async () => {
    const ctx = createService({ task: { status: 'READY' } });
    const task = await ctx.service.syncDistribution('t1');
    expect(task.status).toBe('READY');
    expect(ctx.prisma.momentDraft.findUnique).not.toHaveBeenCalled();
  });

  it('非法状态迁移（DISTRIBUTED 终态）被状态机拒绝', () => {
    expect(assertTransition('DISTRIBUTED', 'DISTRIBUTING')).toBe(false);
  });
});

// ============================================
// 分发回执（P2.5）：成员发表回执 + 互动数据（拉模式零耦合，只读 moment 草稿快照）
// ============================================
describe('ContentTaskService.getDistribution', () => {
  it('无 publishRef → draft 为 null（不查 momentDraft）', async () => {
    const ctx = createService({ task: { status: 'READY', publishRef: null } });
    const resp = await ctx.service.getDistribution('t1');
    expect(resp.taskStatus).toBe('READY');
    expect(resp.draft).toBeNull();
    expect(ctx.prisma.momentDraft.findUnique).not.toHaveBeenCalled();
  });

  it('有关联回执：publishTotal/publishDone 计数 + interactions 透传', async () => {
    const ctx = createService({
      task: { status: 'DISTRIBUTED', publishRef: { momentDraftId: 'draft-1', momentId: 'mom_1' } },
    });
    ctx.prisma.momentDraft.findUnique.mockResolvedValue({
      id: 'draft-1',
      status: 'TASK_CREATED',
      momentId: 'mom_1',
      publishStatus: [
        { userid: 'a', published: true },
        { userid: 'b', published: true },
        { userid: 'c', published: false },
      ],
      interactions: { likeCount: 5, commentCount: 2 },
      publishSyncedAt: new Date('2026-10-21T03:00:00Z'),
      interactionsSyncedAt: new Date('2026-10-21T03:00:00Z'),
      deletedAt: null,
    });
    const resp = await ctx.service.getDistribution('t1');
    expect(resp.draft).not.toBeNull();
    expect(resp.draft.publishTotal).toBe(3);
    expect(resp.draft.publishDone).toBe(2);
    expect(resp.draft.interactions).toEqual({ likeCount: 5, commentCount: 2 });
    expect(ctx.prisma.momentDraft.findUnique).toHaveBeenCalledWith({
      where: { id: 'draft-1' },
      select: expect.objectContaining({ publishStatus: true, interactions: true }),
    });
  });

  it('关联草稿已删 → draft 为 null（不暴露已删快照）', async () => {
    const ctx = createService({
      task: { status: 'DISTRIBUTED', publishRef: { momentDraftId: 'draft-1' } },
    });
    ctx.prisma.momentDraft.findUnique.mockResolvedValue({ id: 'draft-1', deletedAt: new Date() });
    const resp = await ctx.service.getDistribution('t1');
    expect(resp.draft).toBeNull();
  });
});

// ============================================
// content_carousel 卡片组生成（P3:xhs-cards 管线系统化）
// ============================================

const CAROUSEL_JSON = JSON.stringify({
  pages: [
    {
      prototype: 'cover',
      fields: { eyebrow: '写给老板', title: '你的私域\\n经得起[[一次离职]]吗' },
    },
    { prototype: 'lab', fields: { title: '一张接手卡', slogan: '记忆存在系统里' } },
  ],
  titleOptions: ['当销冠提离职，老板第一反应是数好友'],
  body: '🔹上周和一个老板吃饭……',
  hashtags: ['私域运营', '创业日常'],
  publishNotes: '首图必须第 1 张',
});

describe('ContentTaskService.generateCarousel', () => {
  let ctx: ReturnType<typeof createService>;
  beforeEach(() => {
    ctx = createService({
      task: { channel: 'XIAOHONGSHU', contentType: 'CAROUSEL' },
    });
  });

  it('生成成功 → READY + output.pages 过滤未知原型 + AI 标识', async () => {
    ctx.llmClient.chatJson.mockResolvedValue(
      JSON.stringify({
        ...JSON.parse(CAROUSEL_JSON),
        pages: [
          ...JSON.parse(CAROUSEL_JSON).pages,
          { prototype: 'unknown-proto', fields: { x: 1 } },
        ],
      }),
    );
    const updated: any = await ctx.service.generateCarousel('t1', 'a1');
    expect(updated.status).toBe('READY');
    expect(updated.output.pages).toHaveLength(2); // 未知原型被过滤
    expect(updated.output.pages[0].prototype).toBe('cover');
    expect(updated.output.aiGenerated).toBe(true);
    expect(updated.output.disclaimer).toContain('人工智能');
    expect(updated.compliance.ok).toBe(true);
  });

  it('出参非法（pages 不足/无标题）→ FAILED + 可读 failReason', async () => {
    ctx.llmClient.chatJson.mockResolvedValue(JSON.stringify({ pages: [], titleOptions: [] }));
    await expect(ctx.service.generateCarousel('t1', 'a1')).rejects.toMatchObject({
      errorCode: 'CONTENT_CAROUSEL_GENERATE_FAILED',
    });
    const calls = ctx.prisma.contentTask.update.mock.calls;
    const update = calls[calls.length - 1][0];
    expect(update.data.status).toBe('FAILED');
    expect(update.data.failReason).toBeTruthy();
  });

  it('合规命中（页面正文含禁用词）→ FAILED + 产物留存', async () => {
    ctx.llmClient.chatJson.mockResolvedValue(CAROUSEL_JSON);
    ctx.compliance.checkWords.mockReturnValue({ ok: false, words: ['最好'] });
    await expect(ctx.service.generateCarousel('t1', 'a1')).rejects.toMatchObject({
      errorCode: 'CONTENT_COMPLIANCE_BLOCKED',
    });
    const calls = ctx.prisma.contentTask.update.mock.calls;
    const update = calls[calls.length - 1][0];
    expect(update.data.status).toBe('FAILED');
    expect(update.data.output).toBeTruthy(); // 产物留存供运营查看
  });
});

// ============================================
// 风格模板（F10 增强）：文风段注入 + 生成快照 + 零回归
// ============================================

const TPL_TEXT_CONFIG: ContentStyleTextConfig = {
  tone: '温柔真诚的朋友口吻：像信任的闺蜜分享真实体验',
  audience: '注重生活品质的 C 端消费者',
  lengthPolicy: 'standard',
  emojiDensity: 'medium',
  structurePreference: '场景切入→感受→转折→轻建议',
  bannedElements: ['绝对化断言', '命令式催促'],
};

describe('buildStyleSection（纯函数）', () => {
  it('六字段映射齐全 + 合规最高优先声明', () => {
    const section = buildStyleSection('暖调杂志 · 种草口吻', TPL_TEXT_CONFIG);
    expect(section).toContain('## 本单文风指令（风格模板：暖调杂志 · 种草口吻）');
    expect(section).toContain('- 语气：温柔真诚的朋友口吻：像信任的闺蜜分享真实体验');
    expect(section).toContain('- 受众：注重生活品质的 C 端消费者');
    expect(section).toContain('默认（正文 ≤1000 字');
    expect(section).toContain('每节可用 1-2 个 emoji');
    expect(section).toContain('- 结构偏好：场景切入→感受→转折→轻建议');
    expect(section).toContain('- 禁用元素：绝对化断言、命令式催促');
    expect(section).toContain('严禁出现「第一」');
    expect(section).toContain('始终最高优先');
    expect(section).toContain('其文风不作为本单依据');
  });

  it('空可选字段不产生空行；concise/none 映射正确', () => {
    const section = buildStyleSection('t', {
      tone: 'x',
      audience: '',
      lengthPolicy: 'concise',
      emojiDensity: 'none',
      structurePreference: '',
      bannedElements: [],
    });
    expect(section).not.toContain('- 受众：');
    expect(section).not.toContain('- 结构偏好：');
    expect(section).not.toContain('- 禁用元素：');
    expect(section).toContain('正文 ≤500 字');
    expect(section).toContain('不使用 emoji');
  });
});

describe('ContentTaskService.generateCarousel 风格模板', () => {
  it('未选模板：prompt 不含文风段（零回归）+ 快照落默认基线', async () => {
    const ctx = createService({ task: { channel: 'XIAOHONGSHU', contentType: 'CAROUSEL' } });
    ctx.llmClient.chatJson.mockResolvedValue(CAROUSEL_JSON);
    await ctx.service.generateCarousel('t1', 'a1');
    const content = ctx.llmClient.chatJson.mock.calls[0][0].messages[0].content;
    expect(content).not.toContain('本单文风指令');
    const readyUpdate =
      ctx.prisma.contentTask.update.mock.calls[
        ctx.prisma.contentTask.update.mock.calls.length - 1
      ][0];
    expect(readyUpdate.data.styleSnapshot.templateId).toBeNull();
    expect(readyUpdate.data.styleSnapshot.visualTheme).toBe('CLASSIC_BLUE');
  });

  it('选模板：prompt 含文风段且排在人设段之后 + READY 落快照', async () => {
    const ctx = createService({
      task: { channel: 'XIAOHONGSHU', contentType: 'CAROUSEL', styleTemplateId: 'tpl1' },
    });
    ctx.prisma.contentStyleTemplate.findFirst.mockResolvedValue({
      id: 'tpl1',
      name: '暖调杂志 · 种草口吻',
      visualTheme: 'WARM_MAGAZINE',
      textConfig: TPL_TEXT_CONFIG,
    });
    ctx.llmClient.chatJson.mockResolvedValue(CAROUSEL_JSON);
    await ctx.service.generateCarousel('t1', 'a1');
    const content = ctx.llmClient.chatJson.mock.calls[0][0].messages[0].content as string;
    expect(content).toContain('## 本单文风指令（风格模板：暖调杂志 · 种草口吻）');
    expect(content.indexOf('人设与语气')).toBeLessThan(content.indexOf('本单文风指令'));
    const readyUpdate =
      ctx.prisma.contentTask.update.mock.calls[
        ctx.prisma.contentTask.update.mock.calls.length - 1
      ][0];
    expect(readyUpdate.data.styleSnapshot.templateId).toBe('tpl1');
    expect(readyUpdate.data.styleSnapshot.visualTheme).toBe('WARM_MAGAZINE');
    expect(readyUpdate.data.styleSnapshot.textConfig.tone).toContain('闺蜜');
    expect(readyUpdate.data.styleSnapshot.snapshottedAt).toBeTruthy();
  });

  it('模板失效（已删/停用，findFirst 空）→ 回默认基线', async () => {
    const ctx = createService({
      task: { channel: 'XIAOHONGSHU', contentType: 'CAROUSEL', styleTemplateId: 'tpl-gone' },
    });
    ctx.llmClient.chatJson.mockResolvedValue(CAROUSEL_JSON);
    await ctx.service.generateCarousel('t1', 'a1');
    const content = ctx.llmClient.chatJson.mock.calls[0][0].messages[0].content;
    expect(content).not.toContain('本单文风指令');
    const readyUpdate =
      ctx.prisma.contentTask.update.mock.calls[
        ctx.prisma.contentTask.update.mock.calls.length - 1
      ][0];
    expect(readyUpdate.data.styleSnapshot.templateId).toBeNull();
  });

  it('合规拦截 FAILED 路径同样落快照', async () => {
    const ctx = createService({
      task: { channel: 'XIAOHONGSHU', contentType: 'CAROUSEL', styleTemplateId: 'tpl1' },
    });
    ctx.prisma.contentStyleTemplate.findFirst.mockResolvedValue({
      id: 'tpl1',
      name: '深色高对比 · 测评口吻',
      visualTheme: 'DARK_CONTRAST',
      textConfig: TPL_TEXT_CONFIG,
    });
    ctx.llmClient.chatJson.mockResolvedValue(CAROUSEL_JSON);
    ctx.compliance.checkWords.mockReturnValue({ ok: false, words: ['最好'] });
    await expect(ctx.service.generateCarousel('t1', 'a1')).rejects.toMatchObject({
      errorCode: 'CONTENT_COMPLIANCE_BLOCKED',
    });
    const failedUpdate =
      ctx.prisma.contentTask.update.mock.calls[
        ctx.prisma.contentTask.update.mock.calls.length - 1
      ][0];
    expect(failedUpdate.data.status).toBe('FAILED');
    expect(failedUpdate.data.styleSnapshot.visualTheme).toBe('DARK_CONTRAST');
  });
});

describe('regenerateCarouselPage 风格快照', () => {
  const SNAPSHOT = {
    templateId: 'tpl1',
    templateName: '暖调杂志 · 种草口吻',
    visualTheme: 'WARM_MAGAZINE',
    textConfig: TPL_TEXT_CONFIG,
    snapshottedAt: '2026-10-22T00:00:00.000Z',
  };

  function readyCtx(styleSnapshot: unknown) {
    return createService({
      task: {
        channel: 'XIAOHONGSHU',
        contentType: 'CAROUSEL',
        status: 'READY',
        output: JSON.parse(CAROUSEL_JSON),
        styleSnapshot,
      },
    });
  }

  it('有快照：修复 prompt 拼文风段（防单页重写漂移）', async () => {
    const ctx = readyCtx(SNAPSHOT);
    ctx.llmClient.chatJson.mockResolvedValue(JSON.stringify({ fields: { title: '重写后' } }));
    await ctx.service.regenerateCarouselPage('t1', 0, undefined, 'a1');
    const content = ctx.llmClient.chatJson.mock.calls[0][0].messages[0].content;
    expect(content).toContain('本单文风指令（风格模板：暖调杂志 · 种草口吻）');
  });

  it('无快照（存量任务）：修复 prompt 不含文风段', async () => {
    const ctx = readyCtx(null);
    ctx.llmClient.chatJson.mockResolvedValue(JSON.stringify({ fields: { title: '重写后' } }));
    await ctx.service.regenerateCarouselPage('t1', 0, undefined, 'a1');
    const content = ctx.llmClient.chatJson.mock.calls[0][0].messages[0].content;
    expect(content).not.toContain('本单文风指令');
  });
});

// ============================================
// 合成图片回填 + 公域派发（P3）
// ============================================

describe('ContentTaskService.attachGeneratedAssets / dispatch', () => {
  let ctx: ReturnType<typeof createService>;
  beforeEach(() => {
    ctx = createService({
      task: {
        channel: 'XIAOHONGSHU',
        contentType: 'CAROUSEL',
        status: 'READY',
        generatedAssetIds: [],
      },
    });
  });

  it('attachGeneratedAssets：非 READY 拒绝', async () => {
    ctx.prisma.contentAsset.findMany.mockResolvedValue([{ id: 'a1' }]);
    ctx.prisma.contentTask.updateMany.mockResolvedValue({ count: 0 });
    await expect(ctx.service.attachGeneratedAssets('t1', ['a1'], 'admin1')).rejects.toMatchObject({
      errorCode: 'CONTENT_TASK_LOCKED',
    });
  });

  it('attachGeneratedAssets：素材不存在/非图片拒绝', async () => {
    ctx.prisma.contentAsset.findMany.mockResolvedValue([]);
    await expect(ctx.service.attachGeneratedAssets('t1', ['a1'], 'admin1')).rejects.toMatchObject({
      errorCode: 'CONTENT_ASSET_MISSING',
    });
  });

  it('attachGeneratedAssets：READY 覆盖写 generatedAssetIds', async () => {
    ctx.prisma.contentAsset.findMany.mockResolvedValue([{ id: 'a1' }, { id: 'a2' }]);
    await ctx.service.attachGeneratedAssets('t1', ['a1', 'a2'], 'admin1');
    const claim = ctx.prisma.contentTask.updateMany.mock.calls[0][0];
    expect(claim.where.status).toBe('READY');
    expect(claim.data.generatedAssetIds).toEqual(['a1', 'a2']);
  });

  it('dispatch：企微朋友圈通道拒绝（走 sendToMoment）', async () => {
    ctx = createService({ task: { channel: 'WECOM_MOMENT', status: 'READY' } });
    await expect(ctx.service.dispatch('t1', 'e1', 'admin1')).rejects.toMatchObject({
      errorCode: 'CONTENT_TASK_CHANNEL_MISMATCH',
    });
  });

  it('dispatch：员工不存在拒绝', async () => {
    await expect(ctx.service.dispatch('t1', 'e-none', 'admin1')).rejects.toMatchObject({
      errorCode: 'CONTENT_ASSIGNEE_NOT_FOUND',
    });
  });

  it('dispatch：READY → EXPORTED + assigneeId + 应用消息通知', async () => {
    ctx = createService({
      task: { channel: 'XIAOHONGSHU', contentType: 'CAROUSEL', status: 'READY' },
      settings: { WX_WORK_CORP_ID: 'corp', WX_WORK_SECRET: 's', WX_WORK_AGENT_ID: '1000002' },
    });
    ctx.prisma.employee.findUnique.mockResolvedValue({ id: 'e1', wecomUserid: 'zhang' });
    await ctx.service.dispatch('t1', 'e1', 'admin1');
    const claim = ctx.prisma.contentTask.updateMany.mock.calls[0][0];
    expect(claim.data.status).toBe('EXPORTED');
    expect(claim.data.assigneeId).toBe('e1');
    expect(ctx.wecomApi.sendMessage).toHaveBeenCalledTimes(1);
    const msg = ctx.wecomApi.sendMessage.mock.calls[0][1];
    expect(msg.touser).toBe('zhang');
    expect(msg.text.content).toContain('/sidebar/#/materials/t1');
  });
});

describe('ContentTaskService.dispatchToStaff / getStaffDispatch（M5-M1 员工端派发）', () => {
  function createDispatchService(taskOverrides: Record<string, unknown> = {}) {
    const ctx = createService({ task: { status: 'READY', ...taskOverrides } });
    // 派发目标字典 mock（dealer/store/staffAccount + 回执）；宽类型挂新键（createService 精确推断不含）
    const prisma = ctx.prisma as unknown as {
      dealer: { findUnique: ReturnType<typeof vi.fn> };
      store: { findFirst: ReturnType<typeof vi.fn> };
      staffAccount: { findUnique: ReturnType<typeof vi.fn>; count: ReturnType<typeof vi.fn> };
      staffContentReceipt: { findMany: ReturnType<typeof vi.fn> };
    };
    prisma.dealer = {
      findUnique: vi.fn(async ({ where }: { where: { externalId: number } }) =>
        where.externalId === 88
          ? { externalId: 88, parentExternalId: 1, isActive: true }
          : where.externalId === 1
            ? { externalId: 1, parentExternalId: null, isActive: true }
            : null,
      ),
    };
    prisma.store = {
      findFirst: vi.fn(async ({ where }: { where: { externalId?: number } }) =>
        where.externalId === 501 ? { externalId: 501 } : null,
      ),
    };
    prisma.staffAccount = {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        where.id === 'acc-s1' ? { id: 'acc-s1', isActive: true } : null,
      ),
      count: vi.fn(async () => 6),
    };
    prisma.staffContentReceipt = {
      findMany: vi.fn(async () => [
        {
          id: 'r1',
          staffAccountId: 'acc-s1',
          status: 'PUBLISHED',
          publishedPlatforms: ['WECOM_MOMENT'],
          publishedAt: new Date('2026-12-08T12:00:00Z'),
          createdAt: new Date('2026-12-08T11:00:00Z'),
          staffAccount: { name: '店长小美', scope: 'STORE', dealerName: '门店501' },
        },
      ]),
    };
    return ctx;
  }

  it('仅 READY 可派发；非 READY 拒绝且不写范围', async () => {
    const ctx = createDispatchService({ status: 'DISTRIBUTING' });
    // findFirst 感知 where：READY 预检（isReady）按 where 过滤，非 READY 行查不到
    const task = { id: 't1', title: '新品上新', status: 'DISTRIBUTING' };
    ctx.prisma.contentTask.findFirst.mockImplementation(
      async ({ where }: { where?: { status?: string } }) =>
        where?.status === 'READY' ? null : task,
    );
    await expect(
      ctx.service.dispatchToStaff('t1', { dealerExternalId: 88 }, 'admin1'),
    ).rejects.toMatchObject({ errorCode: 'CONTENT_TASK_LOCKED' });
    expect(ctx.prisma.contentTask.updateMany).not.toHaveBeenCalled();
  });

  it('经销商派发：写 staffDealerExternalId + 上级链 staffDealerPath（本级不入链）', async () => {
    const ctx = createDispatchService();
    await ctx.service.dispatchToStaff('t1', { dealerExternalId: 88 }, 'admin1');
    const claim = ctx.prisma.contentTask.updateMany.mock.calls[0][0];
    expect(claim.where).toEqual({ id: 't1', status: 'READY', deletedAt: null });
    expect(claim.data.staffDealerExternalId).toBe(88);
    expect(claim.data.staffDealerPath).toEqual([1]); // 88 的上级链 = [1]，不含本级
    expect(claim.data.staffDispatchedAt).toBeInstanceOf(Date);
  });

  it('覆盖语义：本次未选的范围列被清空（staffStoreId/staffAccountId 置 null）', async () => {
    const ctx = createDispatchService();
    await ctx.service.dispatchToStaff('t1', { dealerExternalId: 88 }, 'admin1');
    const claim = ctx.prisma.contentTask.updateMany.mock.calls[0][0];
    expect(claim.data.staffStoreId).toBeNull();
    expect(claim.data.staffAccountId).toBeNull();
  });

  it('门店/员工派发：写 staffStoreId（Store.externalId）/ staffAccountId', async () => {
    const ctx = createDispatchService();
    await ctx.service.dispatchToStaff('t1', { storeExternalId: 501 }, 'admin1');
    let claim = ctx.prisma.contentTask.updateMany.mock.calls[0][0];
    expect(claim.data.staffStoreId).toBe(501);
    expect(claim.data.staffDealerExternalId).toBeNull();

    await ctx.service.dispatchToStaff('t1', { staffAccountId: 'acc-s1' }, 'admin1');
    claim = ctx.prisma.contentTask.updateMany.mock.calls[1][0];
    expect(claim.data.staffAccountId).toBe('acc-s1');
  });

  it('组合范围：经销商 + 门店 + 员工三类可同时落库', async () => {
    const ctx = createDispatchService();
    await ctx.service.dispatchToStaff(
      't1',
      { dealerExternalId: 88, storeExternalId: 501, staffAccountId: 'acc-s1' },
      'admin1',
    );
    const claim = ctx.prisma.contentTask.updateMany.mock.calls[0][0];
    expect(claim.data).toMatchObject({
      staffDealerExternalId: 88,
      staffStoreId: 501,
      staffAccountId: 'acc-s1',
    });
  });

  it('目标不存在/停用拒绝且不写范围（经销商/门店/员工三类）', async () => {
    const ctx = createDispatchService();
    await expect(
      ctx.service.dispatchToStaff('t1', { dealerExternalId: 999 }, 'admin1'),
    ).rejects.toMatchObject({ errorCode: 'CONTENT_DISPATCH_TARGET_NOT_FOUND' });
    await expect(
      ctx.service.dispatchToStaff('t1', { storeExternalId: 999 }, 'admin1'),
    ).rejects.toMatchObject({ errorCode: 'CONTENT_DISPATCH_TARGET_NOT_FOUND' });
    await expect(
      ctx.service.dispatchToStaff('t1', { staffAccountId: 'acc-none' }, 'admin1'),
    ).rejects.toMatchObject({ errorCode: 'CONTENT_DISPATCH_TARGET_NOT_FOUND' });
    expect(ctx.prisma.contentTask.updateMany).not.toHaveBeenCalled();
  });

  it('派发不改状态机（status 不出现在 updateMany data，企微链路零改动）', async () => {
    const ctx = createDispatchService();
    await ctx.service.dispatchToStaff('t1', { dealerExternalId: 88 }, 'admin1');
    const claim = ctx.prisma.contentTask.updateMany.mock.calls[0][0];
    expect(claim.data.status).toBeUndefined();
  });

  it('效果视图：未派发任务返回空壳', async () => {
    const ctx = createDispatchService({ status: 'READY', staffDispatchedAt: null });
    const view = await ctx.service.getStaffDispatch('t1');
    expect(view).toMatchObject({ dispatched: false, receipts: [] });
  });

  it('效果视图：派发数=范围矩阵反向命中的在册员工 + 回执明细映射', async () => {
    const ctx = createDispatchService({
      staffDispatchedAt: new Date('2026-12-08T10:00:00Z'),
      staffDealerExternalId: 88,
      staffDealerPath: [1],
    });
    const view = await ctx.service.getStaffDispatch('t1');
    expect(view.dispatched).toBe(true);
    // 派发数 where：HQ 全量可见 + DEALER 本级/下级两分支（dealer 派发不写 store/staff 分支）
    const where = (
      (ctx.prisma as Record<string, any>).staffAccount.count as ReturnType<typeof vi.fn>
    ).mock.calls[0][0].where as { OR: unknown[] };
    expect(JSON.stringify(where)).toContain('"HQ"');
    expect(JSON.stringify(where)).toContain('88');
    expect(view.stats).toEqual({ dispatched: 6, remixed: 0, published: 1 });
    expect(view.receipts[0]).toMatchObject({
      staffName: '店长小美',
      staffScope: 'STORE',
      status: 'PUBLISHED',
      publishedPlatforms: ['WECOM_MOMENT'],
    });
  });
});
