import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { EmbeddingService } from './embedding.service';
import { cosine, fuse, KEYWORD_FLOOR, keywordScore } from './knowledge-score';

export interface KnowledgeHit {
  nodeType: string;
  title: string;
  content: string;
  /** 参考链接（条目录入，可空）；KF 解答引用时以链接卡片下发 */
  sourceUrl?: string | null;
  score: number;
}

interface CachedNode {
  id: string;
  nodeType: string;
  title: string;
  content: string;
  sourceUrl: string | null;
  metadataText: string;
  embedding: number[] | null;
  embeddingModel: string | null;
  sort: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const TOP_K = 5;
const REBUILD_BATCH = 16;
const NODE_TYPES: Record<string, string> = { ENTITY: '实体', POLICY: '政策', RECO: '推荐' };
const PROMPT_SECTION_MAX = 1600;
const HIT_CONTENT_MAX = 300;

/**
 * 知识检索服务：内存缓存 ACTIVE 节点 + 关键词/向量（若配置）融合 topK。
 * 单商家知识量级数百条，线性扫描毫秒级；不依赖 pgvector。
 */
@Injectable()
export class KnowledgeService {
  private readonly logger = new Logger(KnowledgeService.name);
  private cache: { nodes: CachedNode[]; loadedAt: number } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly embedding: EmbeddingService,
  ) {}

  /** admin CRUD 后调用；也作 5min TTL 兜底的手动入口 */
  invalidate(): void {
    this.cache = null;
  }

  private async ensureCache(force = false): Promise<CachedNode[]> {
    if (!force && this.cache && Date.now() - this.cache.loadedAt < CACHE_TTL_MS) {
      return this.cache.nodes;
    }
    const rows = await this.prisma.knowledgeNode.findMany({
      where: { deletedAt: null, status: 'ACTIVE' },
      orderBy: [{ sort: 'asc' }, { updatedAt: 'desc' }],
    });
    const nodes: CachedNode[] = rows.map((r) => {
      let embedding: number[] | null = null;
      if (r.embedding) {
        try {
          const parsed = JSON.parse(r.embedding);
          if (Array.isArray(parsed)) embedding = parsed;
        } catch {
          // 坏数据按无向量处理
        }
      }
      return {
        id: r.id,
        nodeType: r.nodeType,
        title: r.title,
        content: r.content,
        sourceUrl: r.sourceUrl,
        metadataText: r.metadata ? JSON.stringify(r.metadata) : '',
        embedding,
        embeddingModel: r.embeddingModel,
        sort: r.sort,
      };
    });
    this.cache = { nodes, loadedAt: Date.now() };
    return nodes;
  }

  /** 检索；query 为客户消息/粘贴对话。任何异常降级为空结果，不阻塞生成链路 */
  async retrieve(query: string, topK = TOP_K): Promise<KnowledgeHit[]> {
    try {
      const q = (query || '').trim();
      if (!q) return [];
      const nodes = await this.ensureCache();
      if (nodes.length === 0) return [];

      // 查询向量化：未配置或失败 → null（纯关键词）
      let queryVector: number[] | null = null;
      const model = this.embedding.getModel();
      if (this.embedding.isConfigured() && model) {
        try {
          queryVector = (await this.embedding.embed([q]))[0] ?? null;
        } catch (e: any) {
          this.logger.warn(`查询向量化失败，降级关键词检索: ${e?.message}`);
        }
      }

      const hits: KnowledgeHit[] = [];
      for (const n of nodes) {
        const kw = keywordScore(q, n.title, `${n.title}\n${n.content}\n${n.metadataText}`);
        let vec: number | null = null;
        if (queryVector && n.embedding && n.embeddingModel === model) {
          vec = cosine(queryVector, n.embedding);
        }
        const score = fuse(kw, vec);
        if (score >= KEYWORD_FLOOR) {
          hits.push({
            nodeType: n.nodeType,
            title: n.title,
            content: n.content,
            sourceUrl: n.sourceUrl,
            score,
          });
        }
      }
      hits.sort((a, b) => b.score - a.score);
      return hits.slice(0, topK);
    } catch (e: any) {
      this.logger.warn(`知识检索失败（已降级为空）: ${e?.message}`);
      return [];
    }
  }

  /** 单条生成向量落库；未配置 embedding 时静默跳过。调用方 catch，不阻塞 CRUD */
  async embedNode(id: string): Promise<void> {
    if (!this.embedding.isConfigured()) return;
    const model = this.embedding.getModel();
    if (!model) return;
    const node = await this.prisma.knowledgeNode.findUnique({ where: { id } });
    if (!node) return;
    const text = [node.title, node.content, node.metadata ? JSON.stringify(node.metadata) : '']
      .filter(Boolean)
      .join('\n');
    const [vector] = await this.embedding.embed([text]);
    await this.prisma.knowledgeNode.update({
      where: { id },
      data: {
        embedding: JSON.stringify(vector),
        embeddingModel: model,
        embeddingDim: vector.length,
      },
    });
  }

  /** 全量重算 ACTIVE 节点向量（provider/model 变更后调用）；返回统计 */
  async rebuildIndex(): Promise<{ total: number; embedded: number; failed: number }> {
    if (!this.embedding.isConfigured()) {
      throw new Error('Embedding 未配置（平台参数 → 向量检索）');
    }
    const model = this.embedding.getModel()!;
    const nodes = await this.prisma.knowledgeNode.findMany({
      where: { deletedAt: null, status: 'ACTIVE' },
      select: { id: true, title: true, content: true, metadata: true },
    });
    let embedded = 0;
    let failed = 0;
    for (let i = 0; i < nodes.length; i += REBUILD_BATCH) {
      const batch = nodes.slice(i, i + REBUILD_BATCH);
      const texts = batch.map((n) =>
        [n.title, n.content, n.metadata ? JSON.stringify(n.metadata) : '']
          .filter(Boolean)
          .join('\n'),
      );
      try {
        const vectors = await this.embedding.embed(texts);
        await Promise.all(
          batch.map((n, j) =>
            this.prisma.knowledgeNode.update({
              where: { id: n.id },
              data: {
                embedding: JSON.stringify(vectors[j]),
                embeddingModel: model,
                embeddingDim: vectors[j].length,
              },
            }),
          ),
        );
        embedded += batch.length;
      } catch (e: any) {
        failed += batch.length;
        this.logger.error(`重建索引批次失败: ${e?.message}`);
      }
    }
    this.invalidate();
    return { total: nodes.length, embedded, failed };
  }

  /** 拼装 prompt 注入段；空命中返回 ''（调用方省略该段） */
  formatForPrompt(hits: KnowledgeHit[]): string {
    if (!hits || hits.length === 0) return '';
    const lines = hits.map((h) => {
      const typeLabel = NODE_TYPES[h.nodeType] ?? h.nodeType;
      const ref = h.sourceUrl ? `（参考链接: ${h.sourceUrl}）` : '';
      return `- 【${typeLabel}】${h.title}：${(h.content || '').slice(0, HIT_CONTENT_MAX)}${ref}`;
    });
    const section = [
      '## 知识库参考资料',
      '以下是商家知识库中与当前对话相关的条目，回答与推荐时优先依据这些内容，确保信息准确、不编造；若需给客户发送参考链接，只能原样使用条目给出的链接，禁止编造或修改 URL：',
      ...lines,
    ].join('\n');
    return section.length > PROMPT_SECTION_MAX ? section.slice(0, PROMPT_SECTION_MAX) : section;
  }
}
