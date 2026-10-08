import { Injectable, Logger } from '@nestjs/common';
import type { KfIntentResponse, KfRouteIntent } from '@wesale/shared';
import { parseKfIntentResponse } from '@wesale/shared';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { ProductService } from '../../product/services/product.service';

/** 意图分类结果；SALES 且目录命中时携带产品（发卡用），否则 product 为 undefined */
export interface KfIntentResult {
  intent: KfRouteIntent;
  confidence: number;
  product?: { id: string; name: string; slug: string };
}

/** 分类失败/超时的统一降级：走 CONSULT 生成全流程（可用性优先，不炸接待） */
const FALLBACK_RESULT: KfIntentResult = { intent: 'CONSULT', confidence: 0 };

/** 分类只需最近上下文（比生成层 20 条窗口小） */
const INTENT_HISTORY = 6;

@Injectable()
export class KfIntentService {
  private readonly logger = new Logger(KfIntentService.name);

  constructor(
    private readonly productService: ProductService,
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
  ) {}

  /**
   * 前置意图分类：任何失败（LLM 未配置/超时/解析失败）都降级 CONSULT，不 throw。
   * SALES 时按 recommendedProductId(slug) 在在售目录中命中产品对象；
   * 幻觉 slug / 非 SALES 带值一律视为未命中。
   */
  async classify(
    messages: { role: 'user' | 'assistant'; content: string }[],
  ): Promise<KfIntentResult> {
    try {
      const resolved = await this.agentResolver.resolve('kf_intent');
      if (!resolved.apiUrl || !resolved.apiKey) {
        throw new Error('LLM_API_URL 或 LLM_API_KEY 未配置（且场景未关联有效 LlmConfig）');
      }
      const { apiUrl, apiKey, model, thinkingParam: thinking } = resolved;

      const products = await this.productService.findActive();

      const content = await this.llmClient.chatJson({
        messages: [
          { role: 'system', content: this.buildSystemPrompt(resolved.personaPrompt, products) },
          ...messages.slice(-INTENT_HISTORY),
        ],
        model,
        temperature: resolved.temperature ?? 0.1,
        maxTokens: 200,
        timeoutMs: 8_000,
        apiUrl,
        apiKey,
        thinkingParam: thinking,
      });

      const parsed: KfIntentResponse | null = parseKfIntentResponse(JSON.parse(content));
      if (!parsed) throw new Error('意图响应缺少 intent 字段');

      const product =
        parsed.intent === 'SALES'
          ? products.find((p) => p.slug === parsed.recommendedProductId?.trim())
          : undefined;

      return {
        intent: parsed.intent,
        confidence: parsed.confidence,
        product: product ? { id: product.id, name: product.name, slug: product.slug } : undefined,
      };
    } catch (err: any) {
      this.logger.warn(`意图识别失败，降级 CONSULT 全流程: ${err.message}`);
      return { ...FALLBACK_RESULT };
    }
  }

  /**
   * 分类 prompt 骨架（协议层）：意图定义 + 输出 JSON 契约。
   * personaPrompt（AgentProfile(kf_intent) 人设段，经 resolver trim）作为「业务补充说明」
   * append 到骨架尾部（运营描述自己业务校准意图边界），协议段在骨架内不被改坏；
   * 不提供整段覆盖口（LLM_SYSTEM_PROMPT_OVERRIDE 不适用分类）。
   */
  buildSystemPrompt(
    personaPrompt: string | undefined,
    products: Awaited<ReturnType<ProductService['findActive']>> = [],
  ): string {
    const productsText = products.length
      ? this.productService.formatForPrompt(products)
      : '（暂无在售商品）';

    let prompt = `你是微信客服的意图路由器。根据对话判断客户最新消息的意图，用于分发处理。

## 在售商品目录（仅 SALES 意图时从中选品）
${productsText}

## 意图定义
- SALES: 有购买意向（想买/询价/求推荐/要链接/怎么下单）。必须选出最匹配的一款，recommendedProductId 填其 slug。
- CONSULT: 围绕商品的咨询（功效、用法、区别、活动政策等）或与商品相关的其他问题。
- AFTERSALE: 已购订单的售后问题（退换货、物流、破损、发票、投诉）。
- OFF_TOPIC: 与本店业务完全无关的话题（闲聊、测试、无关提问）。
- UNKNOWN: 无法判断。

## 输出格式
只返回一个 JSON 对象，不要输出任何其他内容：
{ "intent": "OFF_TOPIC", "confidence": 0.85, "recommendedProductId": null }

字段说明：
- intent: 可选值 OFF_TOPIC, CONSULT, SALES, AFTERSALE, UNKNOWN
- confidence: 判断置信度（0-1）
- recommendedProductId: 仅 intent=SALES 时填目录中的 slug，其余一律 null`;

    if (personaPrompt?.trim()) {
      prompt += `\n\n## 业务补充说明（运营配置，用于校准意图边界）\n${personaPrompt.trim()}`;
    }
    return prompt;
  }
}
