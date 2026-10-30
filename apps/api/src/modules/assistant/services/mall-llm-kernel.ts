import { Injectable } from '@nestjs/common';
import type { SalesLlmResponse } from '@wesale/shared';
import { parseSalesLlmResponse } from '@wesale/shared';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { IndustryContextService } from '../../../shared/services/industry-context.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { ProductService } from '../../product/services/product.service';
import { SettingsService } from '../../settings/settings.service';
import { validateSessionTransition } from '../../conversation/services/conversation-state.service';
import type { GenerationContext } from '../../conversation/types';
import { buildMallSkeleton } from './mall-skeleton';

// 商品目录兜底（领域中性）：加载失败时不得编造产品/价格（领域残留审查项，vision §25.6）
const FALLBACK_PRODUCTS =
  '（商品目录暂不可用——请告知用户商品信息稍后提供，严禁编造商品、价格或功效）';

/**
 * mall 导购 LLM 内核（ConversationKernel 的 mall 实现）：mall 骨架 + mall_assistant 场景解析。
 * 与 KF SalesLlmService 同构分化——resolve 场景不同、骨架不同、兜底话术取 profile.fallbackText。
 */
@Injectable()
export class MallLlmKernel {
  constructor(
    private readonly settings: SettingsService,
    private readonly productService: ProductService,
    private readonly agentResolver: AgentResolverService,
    private readonly industryContext: IndustryContextService,
    private readonly llmClient: LlmClientService,
  ) {}

  async generateReply(ctx: GenerationContext): Promise<SalesLlmResponse> {
    const maxHistory = Number(this.settings.get('LLM_MAX_HISTORY_MESSAGES') ?? '20');
    const resolved = await this.agentResolver.resolve('mall_assistant');
    if (!resolved.apiUrl || !resolved.apiKey) {
      throw new Error('LLM_API_URL 或 LLM_API_KEY 未配置（且场景未关联有效 LlmConfig）');
    }

    const systemPrompt = await this.buildSystemPrompt(ctx, resolved.profile);
    const messages: Array<{ role: string; content: string }> = [
      { role: 'system', content: systemPrompt },
    ];
    for (const msg of ctx.messages.slice(-maxHistory)) {
      messages.push({ role: msg.role, content: msg.content });
    }

    const content = await this.llmClient.chatJson({
      messages,
      model: resolved.model,
      temperature: resolved.temperature ?? 0.7,
      maxTokens: 1024,
      timeoutMs: 15_000,
      apiUrl: resolved.apiUrl,
      apiKey: resolved.apiKey,
      thinkingParam: resolved.thinkingParam,
      trace: { ...ctx.trace, sceneKey: 'mall_assistant', llmConfigId: resolved.llmConfigId },
    });
    return this.parseResponse(content);
  }

  /** 骨架组装：产品目录 + 知识段 + 商品上下文段（extraContext）+ 人设叠加（append 尾部，协议段在骨架内不被改坏） */
  async buildSystemPrompt(
    ctx: GenerationContext,
    profile?: { enabled: boolean; personaPrompt?: string | null } | null,
  ): Promise<string> {
    let productsText: string;
    try {
      const products = await this.productService.findActive();
      productsText = this.productService.formatForPrompt(products);
    } catch {
      productsText = FALLBACK_PRODUCTS;
    }

    const skeleton = buildMallSkeleton({
      sessionState: ctx.sessionState,
      intentLevel: ctx.intentLevel,
      turnCount: ctx.turnCount,
      productsText,
      knowledgeSection: ctx.knowledgeRefs,
      productSection: ctx.extraContext,
      industrySection: this.industryContext.getSection() || undefined,
      memorySection: ctx.memorySection,
    });

    const p = profile;
    if (p?.enabled && p.personaPrompt?.trim()) {
      return `${skeleton}\n\n## 人设与语气（运营配置，优先遵守）\n${p.personaPrompt.trim()}`;
    }
    return skeleton;
  }

  parseResponse(raw: string): SalesLlmResponse {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(`LLM 响应 JSON 解析失败: ${raw.slice(0, 200)}`);
    }
    const result = parseSalesLlmResponse(parsed);
    if (!result) throw new Error(`LLM 响应缺少 reply 字段: ${raw.slice(0, 200)}`);
    return result;
  }

  validateTransition(current: string, suggested: string): string {
    return validateSessionTransition(current, suggested);
  }

  /** 兜底话术：AgentProfile.fallbackText 优先（运营可配），缺省固定文案 */
  fallbackResponse(): SalesLlmResponse {
    return {
      reply: '您好，我是商城助手～可以帮您介绍商品、查询订单和积分，请问有什么可以帮您？',
      newState: 'GREETING',
      intentLevel: 'UNKNOWN',
      sendPaymentLink: false,
      escalateToHuman: false,
      confidence: 0,
      recommendedProductId: undefined,
      escalationReason: undefined,
    };
  }
}
