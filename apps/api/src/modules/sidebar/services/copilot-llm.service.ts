import { Injectable, Logger } from '@nestjs/common';
import type { CopilotIntentAnalysis } from '@wesale/shared';
import { parseCopilotIntent } from '@wesale/shared';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { IndustryContextService } from '../../../shared/services/industry-context.service';
import { LlmClientService, type LlmTraceMeta } from '../../../shared/services/llm-client.service';
import { ProductService } from '../../product/services/product.service';
import { SettingsService } from '../../settings/settings.service';

// ─── 类型 ──────────────────────────────────────────────────

export interface CopilotContext {
  contactNickname?: string | null;
  intentLevel: string;
  tags: string[];
  ordersSummary?: string;
  recentMessages: { role: string; content: string }[];
  /** 销售实时粘贴的对话片段（最高优先级上下文，替代拿不到的私聊记录） */
  pastedConversation?: string;
  /** 客户画像段落（长期记忆，customer_profile 场景产物）；空/缺省则不注入 */
  profileSummary?: string;
  /** 客户记忆卡行（结构化长期记忆，formatForPrompt 渲染产物）；空/缺省则不注入 */
  memoryLines?: string;
}

export type IntentAnalysis = CopilotIntentAnalysis;

const STRATEGY_PERSONA: Record<string, string> = {
  A_RATIONAL:
    '策略 A（理性/科普）：以专业、可信的口吻讲清产品成分、原理、适用人群与功效依据，用事实消除疑虑，不夸张不煽情。',
  B_EMOTIONAL:
    '策略 B（感性/逼单）：以温暖、有感染力的口吻唤起情感共鸣，结合限时优惠与稀缺性营造适度紧迫感，推动临门一脚，但不过度施压。',
  C_UPSELL:
    '策略 C（搭售/升级）：在满足当前需求的基础上，自然引入搭配使用效果更好的关联产品，或引导升级到更合适的方案/套餐。',
};

/**
 * 理性↔感性风格倾向（滑杆 tone 0-100，仅 A/B 策略注入；档位与前端展示文案一致）：
 * <50 归 A_RATIONAL、≥50 归 B_EMOTIONAL（strategy 由位置决定），此处只调制表达程度。
 */
export function toneDirective(tone: number): string | null {
  if (!Number.isFinite(tone)) return null;
  const t = Math.round(tone);
  if (t < 20) return '风格纯度：纯理性科普，只讲成分/原理/证据，不带情绪化与营销话术。';
  if (t < 45)
    return `风格倾向：以理性为主（理性约 ${Math.round((100 - t) / 10)} 成），事实为主体，结尾可带一句感性关怀。`;
  if (t <= 55) return '风格倾向：理性与感性均衡，先共情再给一个清晰的理由。';
  if (t < 80)
    return `风格倾向：以感性为主（感性约 ${Math.round(t / 10)} 成），先情绪共鸣，事实做支撑。`;
  return '风格纯度：强感性，情绪共鸣与适度紧迫感为主，但不得编造、不夸张功效。';
}

const FALLBACK_PRODUCTS = '（暂无在售商品目录）';

@Injectable()
export class CopilotLlmService {
  private readonly logger = new Logger(CopilotLlmService.name);

  constructor(
    private readonly settings: SettingsService,
    private readonly productService: ProductService,
    private readonly agentResolver: AgentResolverService,
    private readonly industryContext: IndustryContextService,
    private readonly llmClient: LlmClientService,
  ) {}

  private getLlmConfig() {
    return {
      apiUrl: this.settings.get('LLM_API_URL'),
      apiKey: this.settings.get('LLM_API_KEY'),
      model: this.settings.get('LLM_MODEL') ?? 'deepseek-chat',
    };
  }

  /** 人设叠加段：append 在代码骨架尾部（同 kf_reception 模式，不破坏输出协议） */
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

  /** 是否已配置 LLM（未配置时上层走降级话术） */
  isConfigured(): boolean {
    const { apiUrl, apiKey } = this.getLlmConfig();
    return Boolean(apiUrl && apiKey);
  }

  /**
   * 意图分类 + 心理状态（非流式小调用，JSON 输出）
   * 与 3 策略流式生成解耦：先返回，前端先渲染意图标签。
   * 内部分析调用，保持全局平台参数（不走 AgentProfile 场景配置）
   */
  async classifyIntent(ctx: CopilotContext, trace?: LlmTraceMeta): Promise<IntentAnalysis> {
    const fallback: IntentAnalysis = {
      category: 'GENERAL',
      psychology: { anxiety: 0.5, priceSensitivity: 0.5, trust: 0.5 },
    };
    const { apiUrl, apiKey, model } = this.getLlmConfig();
    if (!apiUrl || !apiKey) return fallback;

    try {
      const content = await this.llmClient.chatJson({
        messages: [
          { role: 'system', content: this.buildIntentPrompt() },
          { role: 'user', content: this.describeContext(ctx) },
        ],
        model,
        temperature: 0.3,
        maxTokens: 1000, // 推理型模型思考也耗 token，过小会导致 content 为空
        timeoutMs: 8_000,
        apiUrl,
        apiKey,
        // 内部分类调用：走全局参数（llmConfigId 空），记账评估「是否值得保留/换更便宜模型」
        trace: { ...trace, sceneKey: 'copilot_copy', props: { sub: 'intent_classify' } },
      });
      return this.parseIntent(content);
    } catch (err: any) {
      this.logger.warn(`意图分类失败，走默认: ${err.message}`);
      return fallback;
    }
  }

  /**
   * 单策略流式生成（纯文本，逐 delta yield）
   * 不用 response_format:json_object——与流式组合会拖垮 TTFT
   * tone：理性↔感性滑杆 0-100（仅 A/B 策略注入风格倾向，C_UPSELL 忽略）
   */
  async *streamStrategy(
    strategy: string,
    ctx: CopilotContext,
    signal?: AbortSignal,
    knowledgeText?: string,
    trace?: LlmTraceMeta,
    tone?: number,
  ): AsyncGenerator<string> {
    const resolved = await this.agentResolver.resolve('copilot_copy');
    const { apiUrl, apiKey, model, thinkingParam: thinking } = resolved;
    if (!apiUrl || !apiKey) throw new Error('LLM 未配置');

    const productsText = await this.loadProductsText();
    // 流式调用无内部超时，跟随调用方 signal（SSE 客户端断开 → abort）
    yield* this.llmClient.chatStream({
      systemPrompt: this.withPersona(
        this.withIndustry(this.buildStrategyPrompt(strategy, productsText, knowledgeText, tone)),
        resolved.personaPrompt,
      ),
      userContent: this.describeContext(ctx),
      model,
      thinkingParam: thinking,
      temperature: resolved.temperature ?? 0.7,
      maxTokens: 400,
      apiUrl,
      apiKey,
      signal,
      trace: { ...trace, sceneKey: 'copilot_copy', llmConfigId: resolved.llmConfigId },
    });
  }

  // ─── prompt 构造 ───────────────────────────────────────

  private async loadProductsText(): Promise<string> {
    try {
      const products = await this.productService.findActive();
      return this.productService.formatForPrompt(products);
    } catch {
      return FALLBACK_PRODUCTS;
    }
  }

  private describeContext(ctx: CopilotContext): string {
    const parts: string[] = [];
    parts.push(`客户昵称：${ctx.contactNickname || '未知'}`);
    parts.push(`意向强度：${ctx.intentLevel}`);
    if (ctx.tags?.length) parts.push(`已有标签：${ctx.tags.join('、')}`);
    if (ctx.ordersSummary) parts.push(`消费画像：${ctx.ordersSummary}`);
    // 客户画像段（长期记忆）：空/缺省时不加行，parts 与既有行为逐字节一致
    if (ctx.profileSummary) parts.push(`客户画像：${ctx.profileSummary}`);
    // 客户记忆卡（结构化长期记忆）：空/缺省时不加行（向后兼容）
    if (ctx.memoryLines) parts.push(`结构化记忆（禁忌类必须遵守）：\n${ctx.memoryLines}`);

    if (ctx.pastedConversation) {
      // 实时粘贴的对话是最高优先级上下文（私聊记录企微不开放，由销售手动粘贴）
      parts.push(
        `当前实时对话（销售刚从聊天窗口粘贴）：\n${ctx.pastedConversation.slice(0, 2000)}`,
      );
    } else if (ctx.recentMessages?.length) {
      const convo = ctx.recentMessages
        .slice(-6)
        .map((m) => `${m.role === 'assistant' ? '客服' : '客户'}：${m.content}`)
        .join('\n');
      parts.push(`最近会话：\n${convo}`);
    } else {
      parts.push('最近会话：（无会话记录，请仅依据画像生成）');
    }
    return parts.join('\n');
  }

  private buildIntentPrompt(): string {
    return `你是销售对话分析助手。根据给定的客户画像与会话，判断客户当前的意图分类与心理状态。

## 意图分类（category，单选）
- USAGE_CONSULTATION: 询问产品用法、成分、适用人群
- OBJECTION_PRICE: 对价格犹豫、嫌贵、要优惠
- SAFETY_CONCERN: 担心安全、副作用、质量、售后
- COMPLAINT: 投诉、抱怨、要求退换
- GENERAL: 一般寒暄或无法判断

## 心理状态（psychology，0-1 浮点）
- anxiety: 焦虑度
- priceSensitivity: 价格敏感度
- trust: 信任度

只返回 JSON，不要其他内容：
{"category":"GENERAL","psychology":{"anxiety":0.5,"priceSensitivity":0.5,"trust":0.5}}`;
  }

  private buildStrategyPrompt(
    strategy: string,
    productsText: string,
    knowledgeText?: string,
    tone?: number,
  ): string {
    const persona = STRATEGY_PERSONA[strategy] || STRATEGY_PERSONA.A_RATIONAL;
    // 滑杆风格倾向：仅 A/B 注入（与 persona 同段强化），C_UPSELL 无程度概念不注入
    const directive =
      (strategy === 'A_RATIONAL' || strategy === 'B_EMOTIONAL') && tone !== undefined
        ? `\n${toneDirective(tone) ?? ''}`
        : '';
    const knowledgeSection = knowledgeText ? `\n${knowledgeText}` : '';
    return `你是企业微信里的销售助手，正在为销售生成一条发给客户的辅助话术。

## 你的策略
${persona}${directive}

## 可推荐的产品
${productsText}${knowledgeSection}

## 要求
- 只输出发给客户的话术正文（纯文本，不要 JSON、不要解释、不要引号包裹）
- 2-4 句话，适合微信聊天，友好专业
- 只推荐上方目录中的产品，不编造产品或价格
- 直接输出话术，不要任何前缀`;
  }

  /**
   * 跟进话术（非流式单条）——销售任务引擎：任务到期后销售点击生成
   * 场景是主动触达（非响应咨询），独立于 3 策略链路；
   * prompt 按任务类型分支：REPURCHASE 复购空瓶关怀 / 其他通用跟进
   */
  async generateFollowupText(
    ctx: CopilotContext,
    task: {
      taskType?: string;
      productName?: string | null;
      daysSinceFulfilled?: number;
      title?: string | null;
      note?: string | null;
      contactId?: string | null;
    },
    knowledgeText?: string,
  ): Promise<string> {
    const resolved = await this.agentResolver.resolve('copilot_copy');
    const { apiUrl, apiKey, model, thinkingParam: thinking } = resolved;
    if (!apiUrl || !apiKey) throw new Error('LLM 未配置');

    const isRepurchase = task.taskType !== 'FOLLOW_UP';
    const productsText = await this.loadProductsText();
    const content = await this.llmClient.chat({
      systemPrompt: this.withPersona(
        this.withIndustry(
          isRepurchase
            ? this.buildRepurchaseFollowupPrompt(productsText, knowledgeText)
            : this.buildGenericFollowupPrompt(
                task.title ?? null,
                task.note ?? null,
                productsText,
                knowledgeText,
              ),
        ),
        resolved.personaPrompt,
      ),
      userContent: [
        this.describeContext(ctx),
        isRepurchase
          ? task.productName
            ? `跟进背景：客户约 ${task.daysSinceFulfilled ?? '?'} 天前购买了「${task.productName}」，现在进入复用/空瓶期`
            : '跟进背景：客户此前有过成交，现在做复购关怀'
          : `跟进背景：${task.title ?? '通用跟进'}${task.note ? `。备注：${task.note}` : ''}`,
      ].join('\n\n'),
      model,
      thinkingParam: thinking,
      temperature: resolved.temperature ?? 0.8,
      maxTokens: 300,
      timeoutMs: 15_000,
      apiUrl,
      apiKey,
      // 复购跟进任务生成：任务粒度归因到客户
      trace: {
        sceneKey: 'copilot_copy',
        llmConfigId: resolved.llmConfigId,
        refType: 'contact',
        refId: task.contactId ?? undefined,
      },
    });
    const trimmed = content.trim();
    if (!trimmed) throw new Error('空响应');
    return trimmed;
  }

  /** 复购跟进 prompt（REPURCHASE 专属：空瓶期关怀 → 自然引导复购） */
  private buildRepurchaseFollowupPrompt(productsText: string, knowledgeText?: string): string {
    const knowledgeSection = knowledgeText ? `\n${knowledgeText}` : '';
    return `你是企业微信里的销售助手，正在为销售生成一条「复购跟进」话术：客户此前买过产品，现已进入复用/空瓶期，主动关怀并自然引导复购。

## 可推荐的产品
${productsText}${knowledgeSection}

## 要求
- 只输出发给客户的话术正文（纯文本，不要 JSON、不要解释、不要引号包裹）
- 2-4 句话，先关怀使用感受（如"用得怎么样啦"），再自然带出续购/搭配理由
- 语气像熟悉的顾问朋友，不硬推销；只推荐上方目录中的产品，不编造价格
- 直接输出话术，不要任何前缀`;
  }

  /** 通用跟进 prompt（FOLLOW_UP：围绕任务标题/备注做关怀式触达，可自然带产品） */
  private buildGenericFollowupPrompt(
    title: string | null,
    note: string | null,
    productsText: string,
    knowledgeText?: string,
  ): string {
    const knowledgeSection = knowledgeText ? `\n${knowledgeText}` : '';
    return `你是企业微信里的销售助手，正在为销售生成一条「跟进提醒」话术。这是销售给客户的主动关怀触达，目标是维持关系、推进任务意图，可以自然带出合适的产品，但不硬推销。

## 任务意图
标题：${title ?? '通用跟进'}${note ? `\n备注：${note}` : ''}

## 可推荐的产品（供自然带出，非必须）
${productsText}${knowledgeSection}

## 要求
- 只输出发给客户的话术正文（纯文本，不要 JSON、不要解释、不要引号包裹）
- 2-4 句话，围绕任务意图自然展开（如关怀近况、提醒事项、邀约沟通），不生硬
- 语气像熟悉的顾问朋友；提及产品时只推荐上方目录中的产品，不编造价格
- 直接输出话术，不要任何前缀`;
  }

  private parseIntent(raw: string): IntentAnalysis {
    // 出参契约（shared）：白名单回退 / clamp / 默认值收敛于 schema；
    // JSON 解析失败由 classifyIntent 既有 catch 接住 → fallback
    return (
      parseCopilotIntent(JSON.parse(raw)) ?? {
        category: 'GENERAL',
        psychology: { anxiety: 0.5, priceSensitivity: 0.5, trust: 0.5 },
      }
    );
  }
}
