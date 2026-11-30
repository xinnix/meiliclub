import { Injectable, Logger } from '@nestjs/common';
import { AgentStyleProfileSchema, type AgentStyleProfile } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { keywordScore, KEYWORD_FLOOR } from '../../knowledge/services/knowledge-score';

/** 提炼出的示例话术（StyleExample 行；检索缓存与 prompt 格式化的载体） */
export type StyleExampleRow = Awaited<
  ReturnType<PrismaService['styleExample']['findMany']>
>[number];

const CACHE_TTL_MS = 60_000; // 5min TTL 的知识缓存对 50 条量级的小库过重，60s 足够
const PROMPT_ITEM_CAP = 300; // 单条示例截断
const PROMPT_TOTAL_CAP = 1500; // 段总长上限（对齐知识段 1600 量级）

const FORMALITY_LABEL: Record<string, string> = {
  CASUAL: '随意口语（可适度用网络语气词/表情）',
  FRIENDLY: '亲切友好（像熟悉的朋友）',
  PROFESSIONAL: '专业正式（顾问式表达）',
  FORMAL: '正式商务（克制、少口语化）',
};

/**
 * AgentProfile.styleProfile（Json）→「## 语气风格」prompt 段。
 * 空/缺省/解析失败返回空串（调用方不注入，prompt 其余部分逐字节不变）。
 * parse 后按手写恒有值类型取值（zod v4 .catch 会把 infer 变 optional，既有坑）。
 */
export function formatStyleProfileSection(raw: unknown): string {
  const parsed = AgentStyleProfileSchema.nullable().safeParse(raw ?? null);
  if (!parsed.success) return '';
  const p = parsed.data as unknown as AgentStyleProfile | null;
  if (!p?.overview) return '';
  const lines: string[] = ['## 语气风格（学习自商家历史接待，优先遵守）', p.overview];
  if (p.traits.length > 0) {
    lines.push(`语气特征：${p.traits.map((t) => `「${t}」`).join(' ')}`);
  }
  if (p.vocabulary.length > 0) {
    lines.push(`高频用语（可自然融入回复）：${p.vocabulary.join('、')}`);
  }
  if (p.taboos.length > 0) {
    lines.push(`语气禁忌（严禁违反）：${p.taboos.map((t) => `「${t}」`).join(' ')}`);
  }
  lines.push(`整体正式度：${FORMALITY_LABEL[p.formality] ?? p.formality}`);
  return `${lines.join('\n')}\n`;
}

/**
 * 示例话术检索（few-shot 注入数据源）。
 * 取数条件：status=ACTIVE 且所属批次 APPLIED——apply/retire 天然切换生效集，
 * PENDING_REVIEW 期的示例不进检索，无需第二套行状态。
 * 内存缓存 60s + applyBatch/retireBatch 后 invalidate()。
 */
@Injectable()
export class StyleExampleService {
  private readonly logger = new Logger(StyleExampleService.name);
  private cache: { examples: StyleExampleRow[]; loadedAt: number } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** apply/retire 后由 StyleTrainingService 调用，下一轮检索立即可见 */
  invalidate(): void {
    this.cache = null;
  }

  private async loadActive(): Promise<StyleExampleRow[]> {
    if (this.cache && Date.now() - this.cache.loadedAt < CACHE_TTL_MS) {
      return this.cache.examples;
    }
    const examples = await this.prisma.styleExample.findMany({
      where: { status: 'ACTIVE', batch: { status: 'APPLIED' } },
      orderBy: { createdAt: 'asc' },
    });
    this.cache = { examples, loadedAt: Date.now() };
    return examples;
  }

  /**
   * 按当前客户消息检索 topK 条示例（keywordScore 对 customerMsg/servicerReply，
   * 镜像知识检索；低于 KEYWORD_FLOOR 丢弃——无匹配宁可不注入）。
   */
  async retrieve(query: string, topK = 3): Promise<StyleExampleRow[]> {
    if (!query?.trim()) return [];
    const examples = await this.loadActive();
    if (examples.length === 0) return [];
    return examples
      .map((e) => ({ e, score: keywordScore(query, e.customerMsg, e.servicerReply) }))
      .filter((x) => x.score >= KEYWORD_FLOOR)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
      .map((x) => x.e);
  }

  /**
   * 组装「## 示例话术参考」prompt 段；空命中返回空串（调用方不注入）。
   * 防照抄条款必须保留：示例来自历史接待，其中的价格/承诺/优惠不一定仍有效。
   */
  formatForPrompt(hits: StyleExampleRow[]): string {
    if (!hits?.length) return '';
    const lines: string[] = [];
    let total = 0;
    for (const h of hits) {
      const item = `- 客户：${h.customerMsg.slice(0, PROMPT_ITEM_CAP)}\n  客服：${h.servicerReply.slice(0, PROMPT_ITEM_CAP)}`;
      if (total + item.length > PROMPT_TOTAL_CAP) break;
      total += item.length;
      lines.push(item);
    }
    if (lines.length === 0) return '';
    return `## 示例话术参考（学习自商家历史接待，模仿语气、句式与节奏；禁止照抄其中的具体价格、承诺与优惠）\n${lines.join('\n')}`;
  }
}
