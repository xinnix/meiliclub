import { beforeEach, describe, expect, it, vi } from 'vitest';
import { KnowledgeService } from './knowledge.service';

/**
 * sourceUrl 贯通：检索命中带出条目参考链接、formatForPrompt 附链接行 + 防编造指令、
 * 无 sourceUrl 时输出与既有格式逐字节一致（回归保护 copilot/sidebar 两个消费方）。
 */

type MockNode = Record<string, unknown> & { title: string; content: string };

function makeDeps(nodes: MockNode[]) {
  const prisma = {
    knowledgeNode: {
      findMany: vi.fn().mockResolvedValue(nodes),
      findUnique: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const embedding = {
    isConfigured: vi.fn().mockReturnValue(false),
    getModel: vi.fn().mockReturnValue(null),
    embed: vi.fn().mockResolvedValue([]),
  };
  const service = new KnowledgeService(
    prisma as unknown as KnowledgeService['prisma'],
    embedding as unknown as KnowledgeService['embedding'],
  );
  return { service, prisma, embedding };
}

const BASE_NODE = {
  id: 'node1',
  nodeType: 'POLICY',
  title: '七天无理由退货政策',
  content: '自签收之日起 7 天内可无理由退货，商品需保持完好。',
  metadata: null,
  status: 'ACTIVE',
  sort: 0,
  embedding: null,
  embeddingModel: null,
  embeddingDim: null,
  sourceUrl: null as string | null,
  deletedAt: null,
};

describe('KnowledgeService sourceUrl 贯通', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('retrieve 命中带出 sourceUrl', async () => {
    const { service } = makeDeps([{ ...BASE_NODE, sourceUrl: 'https://shop.example.com/return' }]);
    const hits = await service.retrieve('退货政策是什么');
    expect(hits).toHaveLength(1);
    expect(hits[0].sourceUrl).toBe('https://shop.example.com/return');
  });

  it('formatForPrompt：有 sourceUrl → 行尾附参考链接 + 段首防编造指令', () => {
    const { service } = makeDeps([]);
    const section = service.formatForPrompt([
      {
        nodeType: 'POLICY',
        title: '七天无理由退货政策',
        content: '自签收之日起 7 天内可无理由退货',
        sourceUrl: 'https://shop.example.com/return',
        score: 0.9,
      },
    ]);
    expect(section).toContain('（参考链接: https://shop.example.com/return）');
    expect(section).toContain('只能原样使用条目给出的链接，禁止编造或修改 URL');
  });

  it('formatForPrompt：无 sourceUrl → 输出与既有格式一致（回归保护 copilot 消费方）', () => {
    const { service } = makeDeps([]);
    const section = service.formatForPrompt([
      { nodeType: 'POLICY', title: '七天无理由退货政策', content: '7 天内可退', score: 0.9 },
    ]);
    expect(section).toBe(
      [
        '## 知识库参考资料',
        '以下是商家知识库中与当前对话相关的条目，回答与推荐时优先依据这些内容，确保信息准确、不编造；若需给客户发送参考链接，只能原样使用条目给出的链接，禁止编造或修改 URL：',
        '- 【政策】七天无理由退货政策：7 天内可退',
      ].join('\n'),
    );
  });

  it('retrieve：空 query / 无节点 → 空结果', async () => {
    const { service } = makeDeps([]);
    expect(await service.retrieve('')).toEqual([]);
    expect(await service.retrieve('退货')).toEqual([]);
  });
});
