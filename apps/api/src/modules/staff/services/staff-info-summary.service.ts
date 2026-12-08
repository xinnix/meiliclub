import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { Prisma } from '@meiliclub/database';
import type { z } from 'zod';
import { ArticleAiSummarySchema, type ArticleAiSummary } from '@meiliclub/shared';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { StaffAgentAuditService } from './staff-agent-audit.service';
import type { StaffIdentity } from '../staff.tokens';

/** 提示词要求的产物结构（generatedAt/model 由服务端落缓存时补，不进模型出参） */
const DIGEST_OUTPUT_SCHEMA = ArticleAiSummarySchema.omit({ generatedAt: true, model: true });
type DigestOutput = z.infer<typeof DIGEST_OUTPUT_SCHEMA>;

/**
 * 资讯 AI 总结（方案 §五 5.1 / M5-N2）：staff_info_digest 场景懒生成三要点 + takeaway。
 * 与 StaffAiTextService 的差异：本场景失败必须返回明确错误（前端显示「总结暂不可用，以原文为准」）
 * 且**不写缓存**（下次可重试），不走模板兜底——故不走 generate() 的 fallbackText 契约，
 * 单独一个薄服务：场景解析 → LLM JSON 单次调用 → zod 校验 → 条件落 articles.aiSummary。
 * 缓存写入带 aiSummary: null 条件（updateMany），并发首读只一次落库；审计照 staff_today 先例。
 */
@Injectable()
export class StaffInfoSummaryService {
  private readonly logger = new Logger(StaffInfoSummaryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
    private readonly audit: StaffAgentAuditService,
  ) {}

  /** 懒生成入口：调用方保证文章员工可见且无缓存（有缓存直接返回是 info service 的事） */
  async generate(
    staff: StaffIdentity,
    article: { id: string; title: string; content: string; category: string | null },
  ): Promise<ArticleAiSummary> {
    const startedAt = Date.now();
    let status: 'SUCCESS' | 'ERROR' = 'SUCCESS';
    let error: string | null = null;
    try {
      const resolved = await this.agentResolver.resolve('staff_info_digest');
      if (!resolved.enabled || !resolved.apiUrl || !resolved.apiKey) {
        throw new ServiceUnavailableException('总结暂不可用，以原文为准');
      }

      const raw = await this.llmClient.chatJson({
        messages: [
          {
            role: 'system',
            content:
              '你是门店员工的学习助手。根据文章正文提炼阅读总结，输出 JSON：' +
              '{"points": ["要点1", "要点2", "要点3"], "takeaway": "一句话"}。' +
              'points 恰好 3 条、每条一句话（不超过 40 字）；takeaway 结合文章分类写一句「和你有关」的通用提示' +
              '（不按门店/经销商身份分版）。只依据正文，不编造数据；只输出 JSON。',
          },
          {
            role: 'user',
            content: JSON.stringify({
              title: article.title,
              category: article.category,
              content: article.content.slice(0, 8000),
            }),
          },
        ],
        model: resolved.model,
        temperature: resolved.temperature ?? 0.4,
        maxTokens: 512,
        timeoutMs: 15_000,
        apiUrl: resolved.apiUrl,
        apiKey: resolved.apiKey,
        thinkingParam: resolved.thinkingParam,
        trace: {
          sceneKey: 'staff_info_digest',
          llmConfigId: resolved.llmConfigId ?? undefined,
          refType: 'article',
          refId: article.id,
        },
      });

      let digest: DigestOutput;
      try {
        // chatJson 出口已做围栏/夹带清洗，这里只管解析与结构校验
        digest = DIGEST_OUTPUT_SCHEMA.parse(JSON.parse(raw));
      } catch {
        status = 'ERROR';
        error = 'summary output parse failed';
        throw new ServiceUnavailableException('总结暂不可用，以原文为准');
      }

      const summary: ArticleAiSummary = {
        ...digest,
        generatedAt: new Date().toISOString(),
        ...(resolved.model ? { model: resolved.model } : {}),
      };
      // 条件落缓存：并发首读只写一次，写输了的拿已落库那份
      const written = await this.prisma.article.updateMany({
        where: { id: article.id, aiSummary: null },
        data: { aiSummary: summary as Prisma.InputJsonValue },
      });
      if (written.count === 0) {
        const fresh = await this.prisma.article.findUnique({
          where: { id: article.id },
          select: { aiSummary: true },
        });
        return (fresh?.aiSummary as ArticleAiSummary) ?? summary;
      }
      return summary;
    } catch (err) {
      // 统一失败语义：503 + 审计 ERROR，缓存不动（下次进页可重试）
      status = 'ERROR';
      error = (err as Error).message;
      this.logger.warn(`[staff-info] staff_info_digest 生成失败（不缓存，可重试）: ${error}`);
      throw new ServiceUnavailableException('总结暂不可用，以原文为准');
    } finally {
      void this.audit
        .recordRun({
          staff,
          sceneKey: 'staff_info_digest',
          status,
          latencyMs: Date.now() - startedAt,
          resultSummary: null,
          error,
          refType: 'article',
          refId: article.id,
        })
        .catch(() => undefined);
    }
  }
}
