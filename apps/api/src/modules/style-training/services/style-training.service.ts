import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@wesale/database';
import {
  AgentStyleProfileSchema,
  StyleSceneTagSchema,
  parseStyleAnalysisResult,
  type AgentStyleProfile,
  type StyleAnalysisResult,
} from '@wesale/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { StyleExampleService } from './style-example.service';
import {
  parseChatLog,
  samplePairsForAnalysis,
  MAX_LINES,
  type ChatLogPair,
} from './chat-log-parser';

/** 批次状态机：DRAFT → ANALYZING → PENDING_REVIEW → APPLIED → RETIRED（FAILED 兜底） */
export type StyleBatchStatus =
  | 'DRAFT'
  | 'ANALYZING'
  | 'PENDING_REVIEW'
  | 'APPLIED'
  | 'RETIRED'
  | 'FAILED';

const ANALYSIS_SYSTEM_PROMPT = `你是电商私域商家的「语气分析师」。商家导入了自己与客户的历史聊天记录，你要从中提炼出这位商家的语气画像，并挑选有代表性的问答示例，供 AI 客服模仿该商家的语气接待客户。

## 语气画像要求
- overview：一段话（100-300 字）概括商家的整体语气风格（如何称呼客户、句子长短、emoji 使用、情绪浓度、专业度），第三人称陈述句
- traits：3-8 条短句特征（如「习惯用『姐妹』称呼客户」「回复前先共情一句」）
- vocabulary：商家高频使用的口头禅/用语/表情符号（最多 15 个）
- taboos：从反面观察到的语气禁忌（最多 5 条，如「从不用命令句」「不催单」；素材无依据则返回 []）
- formality：整体正式度 CASUAL/FRIENDLY/PROFESSIONAL/FORMAL 四选一

## 示例问答要求
- 从素材中挑选 8-12 条最能代表商家回复风格的问答对（sceneTag 从 OFF_TOPIC/GREETING/CONSULT/SALES/AFTERSALE/OTHER 中选）
- 可轻度清理口语杂质（错别字、无意义语气词），但句式、称呼、节奏必须忠实于原素材
- 覆盖不同场景，优先选回复有个人风格的（而非纯事务性应答）

## 红线
- 只基于素材提炼，禁止编造素材中不存在的承诺、优惠、价格
- 只返回一个 JSON 对象，不要任何其他文字：{"styleProfile":{"overview":"…","traits":[…],"vocabulary":[…],"taboos":[…],"formality":"FRIENDLY"},"examples":[{"sceneTag":"CONSULT","customerMsg":"…","servicerReply":"…"}]}
- styleProfile.overview 为空视为失败`;

const ORPHAN_ANALYSIS_MINUTES = 10; // ANALYZING 超过此时长视为进程中断（孤儿批次）
const SAMPLE_MAX_PAIRS = 40;
const SAMPLE_MAX_CHARS = 20_000;
const ERROR_LINES_KEPT = 50; // stats.errorLines 落库条数上限

/**
 * 语气风格训练（商家级 Persona 资产，PRD F5 增强）：
 * 导入历史聊天 → 宽松解析 → LLM 提炼（异步 fire-and-forget）→ 管理端预览编辑 → 确认生效。
 * 生效 = 事务内写 AgentProfile(kf_reception).styleProfile + 激活本批次示例/归档旧示例；
 * 回滚（retire）仅当当前 styleProfile 与批次快照一致才清字段，防误删新批次的生效结果。
 * 批次状态机 CAS 抢占（updateMany where status=<期望值>），与 AgentPipeline.version 同型。
 * 独立 Module 单次声明（带 @Cron 的服务多模块重复 providers 会多实例多次触发）。
 */
@Injectable()
export class StyleTrainingService {
  private readonly logger = new Logger(StyleTrainingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
    private readonly styleExamples: StyleExampleService,
  ) {}

  /** 创建批次：同步解析（纯函数毫秒级），fatal/零对话对直接拒收 */
  async createBatch(params: {
    sourceType: 'PASTE' | 'FILE';
    content: string;
    fileName?: string;
    adminId?: string;
  }): Promise<{ id: string; pairCount: number; turnCount: number; skippedCount: number }> {
    const parsed = parseChatLog(params.content, { maxLines: MAX_LINES });
    if (parsed.fatal) throw new Error(parsed.fatal);
    if (parsed.pairs.length === 0) {
      throw new Error('未解析出任何对话对：请在行首用「客户:/客服:」等角色标记（或使用两列 CSV）');
    }

    const batch = await this.prisma.styleTrainingBatch.create({
      data: {
        sourceType: params.sourceType,
        fileName: params.fileName,
        rawContent: params.content,
        status: 'DRAFT',
        parsedPairs: parsed.pairs as unknown as Prisma.InputJsonValue,
        stats: {
          pairCount: parsed.pairs.length,
          turnCount: parsed.turnCount,
          skippedLines: parsed.skipped.length,
          errorLines: parsed.skipped.slice(0, ERROR_LINES_KEPT),
        },
        createdById: params.adminId,
      },
    });
    return {
      id: batch.id,
      pairCount: parsed.pairs.length,
      turnCount: parsed.turnCount,
      skippedCount: parsed.skipped.length,
    };
  }

  /** 触发提炼：CAS DRAFT→ANALYZING 防双击双跑；fire-and-forget 执行（无队列现实） */
  async analyzeBatch(batchId: string): Promise<{ accepted: boolean }> {
    const claimed = await this.prisma.styleTrainingBatch.updateMany({
      where: { id: batchId, status: 'DRAFT' },
      data: { status: 'ANALYZING', analysisStartedAt: new Date(), analysisError: null },
    });
    if (claimed.count === 0) return { accepted: false };

    // fire-and-forget：异常在 runAnalysis 内部收口为 FAILED，不炸请求
    void this.runAnalysis(batchId).catch((err: Error) => {
      this.logger.error(`批次 ${batchId} 提炼异常: ${err.message}`);
    });
    return { accepted: true };
  }

  /** 提炼执行：抽样 → LLM → 写 draft + examples → PENDING_REVIEW；任何失败落 FAILED */
  private async runAnalysis(batchId: string): Promise<void> {
    try {
      const batch = await this.prisma.styleTrainingBatch.findUnique({ where: { id: batchId } });
      if (!batch || batch.status !== 'ANALYZING') return;

      const pairs = (Array.isArray(batch.parsedPairs)
        ? batch.parsedPairs
        : []) as unknown as ChatLogPair[];
      const sample = samplePairsForAnalysis(pairs, SAMPLE_MAX_PAIRS, SAMPLE_MAX_CHARS);
      const material = sample.pairs
        .map((p, i) => `【对话 ${i + 1}】\n客户：${p.customerMsg}\n客服：${p.servicerReply}`)
        .join('\n\n');

      const resolved = await this.agentResolver.resolve('style_analysis');
      if (!resolved.apiUrl || !resolved.apiKey) {
        throw new Error('style_analysis 场景未配置有效 LLM 接入（AI 中心 → Agent 配置）');
      }

      const content = await this.llmClient.chatJson({
        messages: [
          { role: 'system', content: ANALYSIS_SYSTEM_PROMPT },
          {
            role: 'user',
            content: `以下是商家的历史聊天记录（共 ${sample.total} 对，${sample.truncated ? `已等距抽样 ${sample.pairs.length} 对` : '全量'}）：\n\n${material}`,
          },
        ],
        model: resolved.model,
        temperature: 0.4,
        maxTokens: 4000, // thinking 模型吃 completion token 的既有坑：画像 + 12 条示例余量
        timeoutMs: 45_000,
        apiUrl: resolved.apiUrl,
        apiKey: resolved.apiKey,
        thinkingParam: resolved.thinkingParam,
        trace: {
          sceneKey: 'style_analysis',
          refType: 'style_batch',
          refId: batchId,
          llmConfigId: resolved.llmConfigId,
        },
      });

      const result: StyleAnalysisResult | null = parseStyleAnalysisResult(content);
      if (!result) throw new Error('LLM 返回的语气画像为空或格式不合规');

      await this.prisma.$transaction([
        // 幂等：重跑前清掉本批次旧示例（analyzeBatch 只允许 DRAFT 进入，正常无残留）
        this.prisma.styleExample.deleteMany({ where: { batchId } }),
        this.prisma.styleExample.createMany({
          data: result.examples.map((e) => ({
            batchId,
            sceneTag: e.sceneTag,
            customerMsg: e.customerMsg,
            servicerReply: e.servicerReply,
            status: 'ACTIVE', // 检索只认 batch.status=APPLIED，PENDING_REVIEW 期天然不生效
          })),
        }),
        this.prisma.styleTrainingBatch.update({
          where: { id: batchId, status: 'ANALYZING' },
          data: {
            styleProfileDraft: result.styleProfile as unknown as Prisma.InputJsonValue,
            status: 'PENDING_REVIEW',
          },
        }),
      ]);
      this.logger.log(`批次 ${batchId} 提炼完成：${result.examples.length} 条示例`);
    } catch (err: any) {
      // CAS 写失败原因（批次可能已被并发删除/retire），防覆盖终态
      await this.prisma.styleTrainingBatch
        .updateMany({
          where: { id: batchId, status: 'ANALYZING' },
          data: { status: 'FAILED', analysisError: (err?.message ?? '未知错误').slice(0, 2000) },
        })
        .catch(() => undefined);
      throw err;
    }
  }

  /** 孤儿清扫：进程重启后 ANALYZING 卡死的批次自愈为 FAILED（样式对齐 customer-profile Cron） */
  @Cron('*/5 * * * *')
  async failStalledAnalyses(): Promise<void> {
    const cutoff = new Date(Date.now() - ORPHAN_ANALYSIS_MINUTES * 60_000);
    const res = await this.prisma.styleTrainingBatch.updateMany({
      where: { status: 'ANALYZING', analysisStartedAt: { lt: cutoff } },
      data: {
        status: 'FAILED',
        analysisError: `分析超时（超过 ${ORPHAN_ANALYSIS_MINUTES} 分钟，进程可能中断）`,
      },
    });
    if (res.count > 0) this.logger.warn(`清扫孤儿分析批次 ${res.count} 个`);
  }

  /** 编辑提炼结果（仅 PENDING_REVIEW）：覆盖画像 draft / 重写示例行 */
  async updateDraft(
    batchId: string,
    patch: {
      styleProfile?: unknown;
      examples?: { sceneTag: string; customerMsg: string; servicerReply: string }[];
    },
  ): Promise<void> {
    const batch = await this.prisma.styleTrainingBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw new Error('批次不存在');
    if (batch.status !== 'PENDING_REVIEW') throw new Error('仅待复核状态的批次可编辑');

    const data: Record<string, unknown> = {};
    if (patch.styleProfile !== undefined) {
      const profile = AgentStyleProfileSchema.safeParse(patch.styleProfile);
      // 手写恒有值类型取值（zod v4 .catch 把 infer 变 optional 的既有坑）
      const value = profile.success ? (profile.data as unknown as AgentStyleProfile) : null;
      if (!value || !value.overview) throw new Error('语气画像格式不合规（overview 不能为空）');
      data.styleProfileDraft = value;
    }
    if (patch.examples !== undefined) {
      // 逐条校验并 clamp（镜像 shared parse 的宽松度），空条目丢弃
      const examples = patch.examples
        .map((e) => ({
          sceneTag: StyleSceneTagSchema.catch('OTHER').parse(e.sceneTag),
          customerMsg: String(e.customerMsg ?? '')
            .trim()
            .slice(0, 500),
          servicerReply: String(e.servicerReply ?? '')
            .trim()
            .slice(0, 500),
        }))
        .filter((e) => e.customerMsg && e.servicerReply)
        .slice(0, 20);
      await this.prisma.$transaction([
        this.prisma.styleExample.deleteMany({ where: { batchId } }),
        ...(examples.length > 0
          ? [
              this.prisma.styleExample.createMany({
                data: examples.map((e) => ({ batchId, ...e, status: 'ACTIVE' })),
              }),
            ]
          : []),
      ]);
    }
    if (Object.keys(data).length > 0) {
      await this.prisma.styleTrainingBatch.update({ where: { id: batchId }, data });
    }
  }

  /**
   * 生效（PENDING_REVIEW→APPLIED）：写 kf_reception.styleProfile + 激活本批次示例/归档旧示例。
   * 事务 + 状态 CAS，保证「画像写入 / 示例切换」原子；失效检索缓存放事务外（失败无害，60s TTL 兜底）。
   */
  async applyBatch(batchId: string, adminId?: string): Promise<void> {
    const batch = await this.prisma.styleTrainingBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw new Error('批次不存在');
    if (batch.status !== 'PENDING_REVIEW' || !batch.styleProfileDraft) {
      throw new Error('仅已提炼待复核的批次可生效');
    }
    const appliedProfile = batch.styleProfileDraft;

    const [, claimed] = await this.prisma.$transaction([
      this.prisma.styleExample.updateMany({
        where: { status: 'ACTIVE', batchId: { not: batchId } },
        data: { status: 'ARCHIVED' },
      }),
      this.prisma.styleTrainingBatch.updateMany({
        where: { id: batchId, status: 'PENDING_REVIEW' },
        data: {
          status: 'APPLIED',
          styleProfileApplied: appliedProfile,
          appliedAt: new Date(),
          appliedById: adminId,
        },
      }),
    ]);
    if (claimed.count === 0) throw new Error('批次状态已变化，请刷新后重试');

    await this.prisma.agentProfile.upsert({
      where: { sceneKey: 'kf_reception' },
      update: { styleProfile: appliedProfile },
      create: {
        sceneKey: 'kf_reception',
        name: '客服接待人设',
        enabled: true,
        styleProfile: appliedProfile,
      },
    });
    this.styleExamples.invalidate();
  }

  /**
   * 回滚（APPLIED→RETIRED）：归档本批次示例；styleProfile 仅当当前值与该批次快照一致才清——
   * 中间若已有新批次 apply，当前值属于新批次，绝不能误清。
   */
  async retireBatch(batchId: string): Promise<void> {
    const batch = await this.prisma.styleTrainingBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw new Error('批次不存在');
    if (batch.status !== 'APPLIED') throw new Error('仅已生效的批次可回滚');

    const claimed = await this.prisma.styleTrainingBatch.updateMany({
      where: { id: batchId, status: 'APPLIED' },
      data: { status: 'RETIRED' },
    });
    if (claimed.count === 0) throw new Error('批次状态已变化，请刷新后重试');

    const profile = await this.prisma.agentProfile.findUnique({
      where: { sceneKey: 'kf_reception' },
    });
    if (
      profile &&
      JSON.stringify(profile.styleProfile ?? null) ===
        JSON.stringify(batch.styleProfileApplied ?? null)
    ) {
      await this.prisma.agentProfile.update({
        where: { sceneKey: 'kf_reception' },
        data: { styleProfile: null },
      });
    }
    await this.prisma.styleExample.updateMany({ where: { batchId }, data: { status: 'ARCHIVED' } });
    this.styleExamples.invalidate();
  }

  /** 删除批次：仅终态可删（APPLIED 须先回滚），保审计链 */
  async deleteBatch(batchId: string): Promise<void> {
    const batch = await this.prisma.styleTrainingBatch.findUnique({ where: { id: batchId } });
    if (!batch) return;
    if (!['DRAFT', 'FAILED', 'RETIRED'].includes(batch.status)) {
      throw new Error('仅草稿/失败/已回滚的批次可删除（已生效批次请先回滚）');
    }
    await this.prisma.styleTrainingBatch.delete({ where: { id: batchId } }); // examples 级联
    this.styleExamples.invalidate();
  }
}
