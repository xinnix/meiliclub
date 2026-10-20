import { beforeEach, describe, expect, it, vi } from 'vitest';
import { KnowledgeService, parseKnowledgeMarkdown } from './knowledge.service';

/**
 * sourceUrl 贯通：检索命中带出条目参考链接、formatForPrompt 附链接行 + 防编造指令、
 * 无 sourceUrl 时输出与既有格式逐字节一致（回归保护 copilot/sidebar 两个消费方）。
 */

type MockNode = Record<string, unknown> & { title: string; content: string };

function makeDeps(nodes: MockNode[], assets: Record<string, unknown>[] = []) {
  const prisma = {
    knowledgeNode: {
      findMany: vi.fn().mockResolvedValue(nodes),
      findUnique: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({}),
    },
    contentAsset: {
      findMany: vi.fn().mockResolvedValue(assets),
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

describe('KnowledgeService 关联素材（F10 P1）', () => {
  beforeEach(() => vi.restoreAllMocks());

  const ASSET = {
    id: 'asset1',
    type: 'IMAGE',
    caption: '产品使用步骤图',
    assetUrl: 'assets/image/steps.png',
  };

  it('retrieve 按 assetIds 带出素材（相对路径拼装为完整 URL）', async () => {
    const { service, prisma } = makeDeps([{ ...BASE_NODE, assetIds: ['asset1'] }], [ASSET]);
    const hits = await service.retrieve('退货政策是什么');
    expect(hits).toHaveLength(1);
    expect(hits[0].assets).toHaveLength(1);
    expect(hits[0].assets?.[0]).toMatchObject({ type: 'IMAGE', caption: '产品使用步骤图' });
    expect(hits[0].assets?.[0].url).toMatch(/assets\/image\/steps\.png$/);
    expect(prisma.contentAsset.findMany).toHaveBeenCalledTimes(1);
  });

  it('无 assetIds → 不查素材表，命中无 assets（既有消费方零感知）', async () => {
    const { service, prisma } = makeDeps([{ ...BASE_NODE }]);
    const hits = await service.retrieve('退货政策是什么');
    expect(hits[0].assets).toEqual([]);
    expect(prisma.contentAsset.findMany).not.toHaveBeenCalled();
  });

  it('formatForPrompt：有素材 → 行尾附「关联素材」；无素材 → 输出与既有格式一致', () => {
    const { service } = makeDeps([]);
    const withAssets = service.formatForPrompt([
      {
        nodeType: 'ENTITY',
        title: '精华液 A',
        content: '主打烟酰胺',
        assets: [
          { type: 'IMAGE', caption: '使用步骤图', url: 'https://cdn.example.com/steps.png' },
        ],
        score: 0.9,
      },
    ]);
    expect(withAssets).toContain(
      '（关联素材: 图片「使用步骤图」https://cdn.example.com/steps.png）',
    );

    const withoutAssets = service.formatForPrompt([
      { nodeType: 'ENTITY', title: '精华液 A', content: '主打烟酰胺', assets: [], score: 0.9 },
    ]);
    expect(withoutAssets).not.toContain('关联素材');
  });

  it('素材已删（查不到）→ 静默跳过，不产生空的关联素材行', async () => {
    const { service } = makeDeps([{ ...BASE_NODE, assetIds: ['gone'] }], []);
    const hits = await service.retrieve('退货政策是什么');
    expect(hits).toHaveLength(1);
    expect(hits[0].assets).toEqual([]);
  });

  it('素材查询异常 → 检索仍返回命中（只丢关联素材行）', async () => {
    const { service, prisma } = makeDeps([{ ...BASE_NODE, assetIds: ['asset1'] }]);
    prisma.contentAsset.findMany.mockRejectedValue(new Error('db down'));
    const hits = await service.retrieve('退货政策是什么');
    expect(hits).toHaveLength(1);
    expect(hits[0].assets).toEqual([]);
  });
});

describe('parseKnowledgeMarkdown（领域包三件套导入解析）', () => {
  it('## 分节：首行为标题、其余为正文；首个 ## 前的前言丢弃', () => {
    const md = [
      '# 产品手册\n\n这里是前言，应被丢弃。',
      '## 精华液 A',
      '主打烟酰胺成分。',
      '',
      '适合油皮。',
      '## 面霜 B',
      '含神经酰胺。',
    ].join('\n');
    const { sections, skipped } = parseKnowledgeMarkdown(md);
    expect(sections).toEqual([
      { title: '精华液 A', content: '主打烟酰胺成分。\n\n适合油皮。', truncated: false },
      { title: '面霜 B', content: '含神经酰胺。', truncated: false },
    ]);
    expect(skipped).toBe(0);
  });

  it('空标题或空正文的节跳过并计数', () => {
    const md = '## 只有标题没有正文\n\n## \n有正文但标题为空\n## 正常节\n内容';
    const { sections, skipped } = parseKnowledgeMarkdown(md);
    expect(sections.map((s) => s.title)).toEqual(['正常节']);
    expect(skipped).toBe(2);
  });

  it('### 更深层级留在正文内；超长截断并标记', () => {
    const long = 'x'.repeat(5001);
    const md = `## 产品 A\n### 成分表\n水、甘油\n${long}`;
    const { sections } = parseKnowledgeMarkdown(md);
    expect(sections).toHaveLength(1);
    expect(sections[0].content.startsWith('### 成分表')).toBe(true);
    expect(sections[0].content.length).toBe(5000);
    expect(sections[0].truncated).toBe(true);
  });

  it('CRLF 换行与结尾无换行均正常解析', () => {
    const { sections } = parseKnowledgeMarkdown('## 节一\r\n正文\r\n\r\n## 节二\r\n内容二');
    expect(sections.map((s) => s.title)).toEqual(['节一', '节二']);
    expect(sections[1].content).toBe('内容二');
  });
});
