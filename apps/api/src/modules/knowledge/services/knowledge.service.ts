import { Injectable, Logger } from '@nestjs/common';
import type { ImportIndustryPackInput, IndustryPackImportResult } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { assembleFileUrl, resolveServerUrl } from '../../../shared/utils/file-url';
import { EmbeddingService } from './embedding.service';
import { cosine, fuse, KEYWORD_FLOOR, keywordScore } from './knowledge-score';

export interface KnowledgeHit {
  nodeType: string;
  title: string;
  content: string;
  /** 参考链接（条目录入，可空）；KF 解答引用时以链接卡片下发 */
  sourceUrl?: string | null;
  /** 关联素材（ContentAsset，F10 P1）；命中时由 formatForPrompt 附「关联素材」行 */
  assets?: KnowledgeAssetRef[];
  score: number;
}

/** 知识条目关联的素材引用（已解析为完整 URL） */
export interface KnowledgeAssetRef {
  type: string;
  caption: string | null;
  url: string;
}

interface CachedNode {
  id: string;
  nodeType: string;
  title: string;
  content: string;
  sourceUrl: string | null;
  assetIds: string[];
  metadataText: string;
  embedding: number[] | null;
  embeddingModel: string | null;
  sort: number;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const TOP_K = 5;
const REBUILD_BATCH = 16;
const NODE_TYPES: Record<string, string> = { ENTITY: '实体', POLICY: '政策', RECO: '推荐' };
const ASSET_TYPES: Record<string, string> = { IMAGE: '图片', VIDEO: '视频', DOC: '文档' };

/** 关联素材片段：有说明文字时优先展示（人读更友好），URL 供生成时选用 */
function formatAssetRef(a: KnowledgeAssetRef): string {
  const label = ASSET_TYPES[a.type] ?? a.type;
  return a.caption ? `${label}「${a.caption}」${a.url}` : `${label} ${a.url}`;
}

const PROMPT_SECTION_MAX = 1600;
const HIT_CONTENT_MAX = 300;

/**
 * 知识检索服务：内存缓存 ACTIVE 节点 + 关键词/向量（若配置）融合 topK。
 * 单商家知识量级数百条，线性扫描毫秒级；不依赖 pgvector。
 */
@Injectable()
export class KnowledgeService {
  private readonly logger = new Logger(KnowledgeService.name);
  private cache: {
    nodes: CachedNode[];
    /** 素材 id → 引用（与 nodes 同一次重建加载，避免命中时逐条查库） */
    assets: Map<string, KnowledgeAssetRef>;
    loadedAt: number;
  } | null = null;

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
    const assets = await this.loadAssetRefs(rows.flatMap((r) => r.assetIds ?? []));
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
        assetIds: r.assetIds ?? [],
        metadataText: r.metadata ? JSON.stringify(r.metadata) : '',
        embedding,
        embeddingModel: r.embeddingModel,
        sort: r.sort,
      };
    });
    this.cache = { nodes, assets, loadedAt: Date.now() };
    return nodes;
  }

  /**
   * 批量解析素材引用（id → 完整 URL）。
   * 素材缺失（已硬删/停用）时静默跳过：关联行不是必需要素，不能拖垮检索。
   */
  private async loadAssetRefs(ids: string[]): Promise<Map<string, KnowledgeAssetRef>> {
    const map = new Map<string, KnowledgeAssetRef>();
    const unique = [...new Set(ids.filter(Boolean))];
    if (unique.length === 0) return map;
    try {
      const rows = await this.prisma.contentAsset.findMany({
        where: { id: { in: unique }, deletedAt: null },
        select: { id: true, type: true, caption: true, assetUrl: true },
      });
      const serverUrl = resolveServerUrl();
      for (const a of rows) {
        map.set(a.id, {
          type: a.type,
          caption: a.caption,
          url: assembleFileUrl(a.assetUrl, serverUrl),
        });
      }
    } catch (e: any) {
      // 素材是附加信息，查不到只丢「关联素材」行，不能让知识检索整体降级
      this.logger.warn(`关联素材加载失败（已跳过）: ${e?.message}`);
    }
    return map;
  }

  /** 检索；query 为客户消息/粘贴对话。任何异常降级为空结果，不阻塞生成链路 */
  async retrieve(query: string, topK = TOP_K): Promise<KnowledgeHit[]> {
    try {
      const q = (query || '').trim();
      if (!q) return [];
      const nodes = await this.ensureCache();
      if (nodes.length === 0) return [];
      const assetRefs = this.cache?.assets ?? new Map<string, KnowledgeAssetRef>();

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
            assets: n.assetIds
              .map((id) => assetRefs.get(id))
              .filter(Boolean) as KnowledgeAssetRef[],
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
      const assets = h.assets?.length
        ? `（关联素材: ${h.assets.map(formatAssetRef).join('、')}）`
        : '';
      return `- 【${typeLabel}】${h.title}：${(h.content || '').slice(0, HIT_CONTENT_MAX)}${ref}${assets}`;
    });
    const section = [
      '## 知识库参考资料',
      '以下是商家知识库中与当前对话相关的条目，回答与推荐时优先依据这些内容，确保信息准确、不编造；若需给客户发送参考链接，只能原样使用条目给出的链接，禁止编造或修改 URL：',
      ...lines,
    ].join('\n');
    return section.length > PROMPT_SECTION_MAX ? section.slice(0, PROMPT_SECTION_MAX) : section;
  }

  /**
   * 领域包三件套导入（PRD D11 / vision §25）：product_kb / objection_rules →
   * 知识节点（## 分节，replace 归档旧节点后全量重建、append 追加）；
   * persona_prompt → AgentProfile(kf_reception).personaPrompt 整篇写入。
   * 配置了 Embedding 时导入即重建向量索引（FDE 一步到位），未配置走纯关键词。
   */
  async importIndustryPack(
    input: ImportIndustryPackInput,
    adminId?: string,
  ): Promise<IndustryPackImportResult> {
    const { fileType, mode } = input;

    if (fileType === 'persona_prompt') {
      const personaPrompt = input.content.trim();
      await this.prisma.agentProfile.upsert({
        where: { sceneKey: 'kf_reception' },
        update: { personaPrompt, updatedById: adminId },
        create: {
          sceneKey: 'kf_reception',
          name: '客服接待人设',
          enabled: true,
          personaPrompt,
          createdById: adminId,
          updatedById: adminId,
        },
      });
      return {
        fileType,
        mode,
        sectionsParsed: 1,
        nodesCreated: 0,
        nodesArchived: 0,
        sectionsSkipped: 0,
        sectionsTruncated: 0,
        personaUpdated: true,
      };
    }

    const nodeType = fileType === 'product_kb' ? 'ENTITY' : 'POLICY';
    const { sections, skipped } = parseKnowledgeMarkdown(input.content);
    if (sections.length === 0) {
      throw new Error('未解析到任何 ## 章节或章节均无正文：每个 ## 标题下需有正文内容');
    }

    // 软删旧节点 + 全量重建必须同一事务：否则 createMany 失败时旧节点已被归档，
    // 该类型知识全量清空（列表以 deletedAt 过滤，UI 无法恢复）
    const nodesArchived = await this.prisma.$transaction(async (tx) => {
      let archived = 0;
      if (mode === 'replace') {
        const res = await tx.knowledgeNode.updateMany({
          where: { nodeType, deletedAt: null },
          data: { deletedAt: new Date() },
        });
        archived = res.count;
      }

      await tx.knowledgeNode.createMany({
        data: sections.map((s, i) => ({
          nodeType,
          title: s.title,
          content: s.content,
          status: 'ACTIVE',
          sort: i,
          createdById: adminId,
          updatedById: adminId,
        })),
      });
      return archived;
    });
    this.invalidate();

    // 配置了向量检索时导入即建索引；未配置静默跳过（关键词检索仍可用）
    let embedding: IndustryPackImportResult['embedding'];
    if (this.embedding.isConfigured()) {
      const r = await this.rebuildIndex();
      embedding = { embedded: r.embedded, failed: r.failed };
    }

    return {
      fileType,
      mode,
      sectionsParsed: sections.length + skipped,
      nodesCreated: sections.length,
      nodesArchived,
      sectionsSkipped: skipped,
      sectionsTruncated: sections.filter((s) => s.truncated).length,
      personaUpdated: false,
      embedding,
    };
  }
}

// ─── 领域包 Markdown 解析（纯函数，可单测） ──────────────────

export interface ParsedKnowledgeSection {
  title: string;
  content: string;
  /** 标题>100 / 正文>5000 被截断（与知识库字段上限一致） */
  truncated: boolean;
}

const TITLE_MAX = 100;
const CONTENT_MAX = 5000;

function finalizeSection(title: string, content: string): ParsedKnowledgeSection {
  const truncated = title.length > TITLE_MAX || content.length > CONTENT_MAX;
  return {
    title: title.slice(0, TITLE_MAX),
    content: content.slice(0, CONTENT_MAX),
    truncated,
  };
}

/**
 * ## H2 分节解析：首个 ## 之前的前言丢弃；每节首行为标题、其余为正文；
 * 标题为空或正文为空的节跳过（计入 skipped）。### 及更深层级留在正文内。
 */
export function parseKnowledgeMarkdown(content: string): {
  sections: ParsedKnowledgeSection[];
  skipped: number;
} {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const sections: ParsedKnowledgeSection[] = [];
  let skipped = 0;
  let current: { title: string; body: string[] } | null = null;

  const flush = () => {
    if (!current) return;
    const body = current.body.join('\n').trim();
    if (current.title && body) {
      sections.push(finalizeSection(current.title, body));
    } else {
      skipped++;
    }
    current = null;
  };

  for (const line of lines) {
    const m = line.match(/^##\s+(.*)$/);
    if (m) {
      flush();
      current = { title: m[1].trim(), body: [] };
    } else if (current) {
      current.body.push(line);
    }
  }
  flush();

  return { sections, skipped };
}
