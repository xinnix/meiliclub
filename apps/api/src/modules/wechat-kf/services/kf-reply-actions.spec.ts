import { beforeEach, describe, expect, it, vi } from 'vitest';
import { KfReplyActionsService } from './kf-reply-actions.service';

/**
 * sendKnowledgeReferences 参考下发语义：
 * - 链接卡片：LLM 回抄 URL 精确命中本轮条目 sourceUrl 白名单才发（防编造）
 * - 来源标注：无链接可发（条目未填 sourceUrl / LLM 漏抄 / URL 被白名单拒绝）但命中了知识 → 补发文本
 * - hits 为空（本轮未检索到知识）→ 什么都不发
 */

function makeService() {
  const kfApiService = {
    sendText: vi.fn().mockResolvedValue({}),
    sendLink: vi.fn().mockResolvedValue({}),
  };
  const prisma = {
    conversationMessage: { create: vi.fn().mockResolvedValue({}) },
  };
  const service = new KfReplyActionsService(
    kfApiService as any,
    {} as any,
    prisma as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  (service as any).logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { service, kfApiService, prisma };
}

const ARGS = ['kf1', 'cust1', 'session1', 'CONSULT'] as const;

describe('KfReplyActionsService.sendKnowledgeReferences', () => {
  let ctx: ReturnType<typeof makeService>;

  beforeEach(() => {
    ctx = makeService();
  });

  it('hits 为空时什么都不发', async () => {
    await ctx.service.sendKnowledgeReferences(...ARGS, [], ['https://x']);
    expect(ctx.kfApiService.sendLink).not.toHaveBeenCalled();
    expect(ctx.kfApiService.sendText).not.toHaveBeenCalled();
    expect(ctx.prisma.conversationMessage.create).not.toHaveBeenCalled();
  });

  it('条目无 sourceUrl 且无回抄 → 补发来源标注文本（最多 2 条）并落库 TEXT', async () => {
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
    await ctx.service.sendKnowledgeReferences(...ARGS, hits, []);
    expect(ctx.kfApiService.sendLink).not.toHaveBeenCalled();
    expect(ctx.kfApiService.sendText).toHaveBeenCalledWith(
      'kf1',
      'cust1',
      '📎 参考来源：《孕期哺乳期能用吗》、《神经酰胺屏障修护霜》',
    );
    expect(ctx.prisma.conversationMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        sessionId: 'session1',
        type: 'TEXT',
        internalNote: 'knowledge_reference',
      }),
    });
  });

  it('回抄 URL 命中白名单 → 发链接卡片，不再补文本', async () => {
    const hits = [
      {
        nodeType: 'ENTITY',
        title: '防晒乳',
        content: 'c',
        sourceUrl: 'https://a.example/p',
        score: 1,
      },
    ];
    await ctx.service.sendKnowledgeReferences(...ARGS, hits, ['https://a.example/p']);
    expect(ctx.kfApiService.sendLink).toHaveBeenCalledWith('kf1', 'cust1', {
      title: '防晒乳',
      desc: '来源链接，点击查看详情',
      url: 'https://a.example/p',
    });
    expect(ctx.kfApiService.sendText).not.toHaveBeenCalled();
    expect(ctx.prisma.conversationMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'LINK_CARD', internalNote: 'https://a.example/p' }),
    });
  });

  it('回抄 URL 不在白名单（编造/改写）→ 拒发链接，回退来源标注文本', async () => {
    const hits = [
      {
        nodeType: 'POLICY',
        title: '退换货口径',
        content: 'c',
        sourceUrl: 'https://a.example/p',
        score: 1,
      },
    ];
    await ctx.service.sendKnowledgeReferences(...ARGS, hits, ['https://evil.example/fake']);
    expect(ctx.kfApiService.sendLink).not.toHaveBeenCalled();
    expect(ctx.kfApiService.sendText).toHaveBeenCalledWith(
      'kf1',
      'cust1',
      '📎 参考来源：《退换货口径》',
    );
  });
});
