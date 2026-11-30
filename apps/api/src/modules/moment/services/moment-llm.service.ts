import { Injectable, Logger } from '@nestjs/common';
import type { GenerateMomentCopyInput, MomentCopyVariants } from '@meiliclub/shared';
import { parseMomentCopyVariants } from '@meiliclub/shared';
import { BusinessException } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { IndustryContextService } from '../../../shared/services/industry-context.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { KnowledgeService } from '../../knowledge/services/knowledge.service';

/**
 * 朋友圈文案 AI 生成（AgentProfile 场景 moment_post）
 * 红线：只产出内容建议（文案 + 配图方向提示），无任何发送/发券决策字段；
 * 内容由运营挑选修改后人工下发，发表由成员在企微客户端确认。
 */
@Injectable()
export class MomentLlmService {
  private readonly logger = new Logger(MomentLlmService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly agentResolver: AgentResolverService,
    private readonly knowledgeService: KnowledgeService,
    private readonly industryContext: IndustryContextService,
    private readonly llmClient: LlmClientService,
  ) {}

  /** 人设叠加段：append 在代码骨架尾部（同 copilot_copy 模式，不破坏输出协议） */
  private withPersona(basePrompt: string, persona?: string): string {
    return persona
      ? `${basePrompt}\n\n## 人设与语气（运营配置，优先遵守）\n${persona}`
      : basePrompt;
  }

  /** 领域语境叠加段（行业包 INDUSTRY_CONTEXT；未配置不叠加），位于人设层之前 */
  private withIndustry(basePrompt: string): string {
    const section = this.industryContext.getSection();
    return section ? `${basePrompt}\n\n${section}` : basePrompt;
  }

  async generateCopy(input: GenerateMomentCopyInput): Promise<MomentCopyVariants> {
    const resolved = await this.agentResolver.resolve('moment_post');
    if (!resolved.apiUrl || !resolved.apiKey) {
      throw new BusinessException({
        message: 'LLM 未配置，请先在平台参数或 AI 配置中心接入',
        errorCode: 'LLM_NOT_CONFIGURED',
      });
    }

    // 商品与知识库检索：任一失败降级为空，不阻塞生成
    const product = input.productId
      ? await this.prisma.product.findUnique({ where: { id: input.productId } }).catch(() => null)
      : null;
    const hits = await this.knowledgeService.retrieve(input.purpose, 3).catch(() => []);

    const productText = product
      ? `商品：${product.name}${product.description ? `\n介绍：${String(product.description).slice(0, 300)}` : ''}`
      : '（未关联商品，仅按主题撰写）';
    const knowledgeText = hits.length
      ? hits.map((h) => `- 【${h.title}】${h.content.slice(0, 200)}`).join('\n')
      : '（无检索结果）';

    try {
      const content = await this.llmClient.chatJson({
        messages: [
          {
            role: 'system',
            content: this.withPersona(
              this.withIndustry(this.buildPrompt(productText, knowledgeText)),
              resolved.personaPrompt,
            ),
          },
          { role: 'user', content: `营销目的/主题：${input.purpose}` },
        ],
        model: resolved.model,
        thinkingParam: resolved.thinkingParam,
        temperature: resolved.temperature ?? 0.8,
        maxTokens: 2000, // 推理型模型思考也耗 token，过小会导致 content 为空
        timeoutMs: 30_000,
        apiUrl: resolved.apiUrl,
        apiKey: resolved.apiKey,
        trace: {
          sceneKey: 'moment_post',
          llmConfigId: resolved.llmConfigId,
          ...(input.productId ? { refType: 'product', refId: input.productId } : {}),
        },
      });
      // 出参契约（shared）：过滤空串/截 3 版收敛于 schema；variants 为空视为生成失败
      const parsed = parseMomentCopyVariants(JSON.parse(content));
      if (!parsed) throw new Error('生成结果为空');
      return parsed;
    } catch (err: any) {
      this.logger.warn(`朋友圈文案生成失败: ${err.message}`);
      throw new BusinessException({
        message: '文案生成失败，请重试或直接手写',
        errorCode: 'MOMENT_COPY_GENERATE_FAILED',
      });
    }
  }

  private buildPrompt(productText: string, knowledgeText: string): string {
    return `你是私域运营的朋友圈文案助手，为商家撰写由销售/顾问人设发到微信朋友圈的内容（客户在朋友圈刷到）。

## 输出要求
- 生成 3 版风格不同的文案（如：种草分享 / 活动造势 / 走心关怀），每版 3-6 行、建议 200 字内
- 可适量使用 emoji 与话题标签（#话题），贴合朋友圈阅读习惯
- 只基于下方商品与资料写卖点，不编造功效、价格、资质与限时信息
- 不主动出现「优惠券」「折扣」等促销承诺，除非输入明确给出
- 文案经运营挑选修改后人工下发，由员工确认发表；你只产出内容建议

## 输出 JSON（只返回 JSON，不要其他内容）
{"variants":["版本1","版本2","版本3"],"imageHint":"配图建议一句话（可省略）"}

## 商品资料
${productText}

## 参考资料（知识库检索）
${knowledgeText}`;
  }
}
