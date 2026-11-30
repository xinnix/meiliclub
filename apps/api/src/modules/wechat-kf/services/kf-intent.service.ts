import { Injectable, Logger } from '@nestjs/common';
import type { KfIntentResponse } from '@meiliclub/shared';
import { parseKfIntentResponse } from '@meiliclub/shared';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService, type LlmTraceMeta } from '../../../shared/services/llm-client.service';
import { ProductService } from '../../product/services/product.service';

/** 意图分类结果形状已上移 conversation 模块（S2 引擎抽取）；旧路径保留 re-export */
export type { KfIntentResult } from '../../conversation/services/kf-intent.types';
import type { KfIntentResult } from '../../conversation/services/kf-intent.types';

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
    trace?: LlmTraceMeta,
  ): Promise<KfIntentResult> {
    try {
      const resolved = await this.agentResolver.resolve('kf_intent');
      if (!resolved.apiUrl || !resolved.apiKey) {
        throw new Error('LLM_API_URL 或 LLM_API_KEY 未配置（且场景未关联有效 LlmConfig）');
      }
      const { apiUrl, apiKey, model, thinkingParam: thinking } = resolved;

      const products = await this.productService.findActive();

      // deepseek-flash 在 JSON mode 下偶发返回纯空白(2026-10-16 埋点实测:chars≈tokens、
      // content 全空格,JSON.parse 报 Unexpected end):立即重试一次,两次都失败才降级 CONSULT
      // (分类预算 8s、单次 ~1s,重试成本可控;重试成功不打扰,失败日志用 stringify 让空白可见)
      let parsed: KfIntentResponse | null = null;
      let lastError: Error | null = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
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
            // 分类是小 JSON 任务,thinking 会挤占 200 token 预算(空 content/截断)——profile 未显式开启时默认关
            thinkingParam: thinking ?? { type: 'disabled' },
            trace: { ...trace, sceneKey: 'kf_intent', llmConfigId: resolved.llmConfigId },
          });
          try {
            parsed = parseKfIntentResponse(JSON.parse(content));
          } catch {
            throw new Error(`意图响应非法 JSON: ${JSON.stringify(content.slice(0, 60))}`);
          }
          if (!parsed) throw new Error('意图响应缺少 intent 字段');
          lastError = null;
          break;
        } catch (err: any) {
          lastError = err;
        }
      }
      if (!parsed) {
        throw lastError ?? new Error('意图识别失败(未知错误)');
      }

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

    let prompt = `你是微信客服的意图路由器。判断客户最新一条消息的意图，用于分发处理；历史消息仅作上下文参考。

## 本店业务范围（判断「是否与本店有关」的依据）
1. 商品咨询与选购：下述在售商品的任何问题（功效、用法、区别、价格、活动政策等）。
2. 自助服务：帮客户查询本人的订单、物流进度、积分、消费记录、会员等级。即使客户还没下过单，这类服务请求也属于本店业务。
3. 售后：已购订单的退换货、物流异常、破损、发票、投诉。

## 在售商品目录（仅 SALES 意图时从中选品）
${productsText}

## 意图定义
- CONSULT: 与本店业务相关的咨询或服务请求。包括：围绕商品的咨询；打招呼、寒暄、开场白；询问客服能做什么/有什么服务；要求查订单/查积分/查物流等服务请求；其他与本店相关但无法归入下列类别的问题。
- SALES: 有明确购买/下单意向（想买、求购、要购买链接、怎么下单、询价求购、求推荐）。recommendedProductId 填法（从严）：仅当客户消息**明确指名了一款具体商品**（消息中的商品描述能与目录中某一条唯一对应，或目录中仅一款可对应）时填其 slug；客户只提品类词（如「面霜」且目录有多款面霜）、求推荐、描述需求特征、或要一次购买多款（如「把 A 和 B 一起拍了」）时一律填 null——这些场景由接待流程先文字探需/推荐，不直接发商品卡。
- AFTERSALE: 已购订单的售后问题（退换货、物流、破损、发票、投诉）。
- OFF_TOPIC: 与本店业务完全无关、也没有服务诉求的内容（纯闲聊灌水、明显的机器人测试消息）。注意：打招呼、能力询问、服务请求都不属于 OFF_TOPIC。
- UNKNOWN: 乱码、语无伦次等确实无法理解的消息。注意：判断模糊时选 CONSULT，不要选 UNKNOWN。

## 判定原则
- 宁可误判为 CONSULT，不可误判为 OFF_TOPIC 或 UNKNOWN：CONSULT 会进入正常接待流程，误拒客户的代价远大于多处理一条普通咨询。
- 只有确信与本店业务完全无关时，才判 OFF_TOPIC。
- recommendedProductId 宁可 null 不可乱填：不确定客户指名的是哪一款时一律 null。发错商品卡比晚发一张卡的代价高得多。

## 判定示例
- 「哈喽」「你好」「在吗」→ {"intent": "CONSULT", "confidence": 0.95, "recommendedProductId": null}
- 「你能干什么」「你们有什么服务」→ {"intent": "CONSULT", "confidence": 0.9, "recommendedProductId": null}
- 「查询我的订单」「我的积分还有多少」→ {"intent": "CONSULT", "confidence": 0.9, "recommendedProductId": null}
- 「这款面霜敏感肌能用吗」「这两款有什么区别」「有什么优惠」→ {"intent": "CONSULT", "confidence": 0.85, "recommendedProductId": null}
- 「我要买修护霜」「修护霜怎么下单」「给我来一瓶洁面蜜」→ {"intent": "SALES", "confidence": 0.9, "recommendedProductId": "<该商品 slug>"}
- 「面霜怎么卖」「多少钱」「帮我推荐一款适合干皮的」「怎么下单」→ {"intent": "SALES", "confidence": 0.85, "recommendedProductId": null}（提品类/求推荐但未指名单款，先文字回应）
- 「把洁面蜜和修护霜一起拍了」「这两款打包下单」→ {"intent": "SALES", "confidence": 0.9, "recommendedProductId": null}
- 「上周买的还没发货」「我要退货」→ {"intent": "AFTERSALE", "confidence": 0.9, "recommendedProductId": null}
- 「今天天气怎么样」「给我讲个笑话」「test」→ {"intent": "OFF_TOPIC", "confidence": 0.9, "recommendedProductId": null}

## 输出格式
只返回一个 JSON 对象，不要输出任何其他内容：
{ "intent": "CONSULT", "confidence": 0.9, "recommendedProductId": null }

字段说明：
- intent: 可选值 CONSULT, SALES, AFTERSALE, OFF_TOPIC, UNKNOWN
- confidence: 判断置信度（0-1）
- recommendedProductId: 仅 intent=SALES 且客户明确指名一款具体商品时填目录中的 slug，其余一律 null（不确定就 null，禁止替客户选品）`;

    if (personaPrompt?.trim()) {
      prompt += `\n\n## 业务补充说明（运营配置，用于校准意图边界）\n${personaPrompt.trim()}`;
    }
    return prompt;
  }
}
