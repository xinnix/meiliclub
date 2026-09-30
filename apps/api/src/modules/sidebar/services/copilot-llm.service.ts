import { Injectable, Logger } from '@nestjs/common';
import type { CopilotIntentAnalysis } from '@wesale/shared';
import { parseCopilotIntent, parseCopilotUserTags } from '@wesale/shared';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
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

const FALLBACK_PRODUCTS = '（暂无在售商品目录）';

@Injectable()
export class CopilotLlmService {
  private readonly logger = new Logger(CopilotLlmService.name);

  constructor(
    private readonly settings: SettingsService,
    private readonly productService: ProductService,
    private readonly agentResolver: AgentResolverService,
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
  async classifyIntent(ctx: CopilotContext): Promise<IntentAnalysis> {
    const fallback: IntentAnalysis = {
      category: 'GENERAL',
      psychology: { anxiety: 0.5, priceSensitivity: 0.5, trust: 0.5 },
    };
    const { apiUrl, apiKey, model } = this.getLlmConfig();
    if (!apiUrl || !apiKey) return fallback;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const res = await fetch(`${apiUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: this.buildIntentPrompt() },
            { role: 'user', content: this.describeContext(ctx) },
          ],
          response_format: { type: 'json_object' },
          temperature: 0.3,
          max_tokens: 1000, // 推理型模型思考也耗 token，过小会导致 content 为空
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`LLM ${res.status}`);
      const data = await res.json();
      const content = data.choices?.[0]?.message?.content;
      if (!content) throw new Error('空响应');
      return this.parseIntent(content);
    } catch (err: any) {
      this.logger.warn(`意图分类失败，走默认: ${err.message}`);
      return fallback;
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * 单策略流式生成（纯文本，逐 delta yield）
   * 不用 response_format:json_object——与流式组合会拖垮 TTFT
   */
  async *streamStrategy(
    strategy: string,
    ctx: CopilotContext,
    signal?: AbortSignal,
    knowledgeText?: string,
  ): AsyncGenerator<string> {
    const resolved = await this.agentResolver.resolve('copilot_copy');
    const { apiUrl, apiKey, model, thinkingParam: thinking } = resolved;
    if (!apiUrl || !apiKey) throw new Error('LLM 未配置');

    const productsText = await this.loadProductsText();
    const res = await fetch(`${apiUrl}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content: this.withPersona(
              this.buildStrategyPrompt(strategy, productsText, knowledgeText),
              resolved.personaPrompt,
            ),
          },
          { role: 'user', content: this.describeContext(ctx) },
        ],
        ...(thinking ? { thinking } : {}),
        stream: true,
        temperature: resolved.temperature ?? 0.7,
        max_tokens: 400,
      }),
      signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`LLM ${res.status} ${text.slice(0, 120)}`);
    }

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') return;
          try {
            const json = JSON.parse(payload);
            const delta = json.choices?.[0]?.delta?.content;
            if (delta) yield delta;
          } catch {
            /* 跳过非法分片 */
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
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

  /**
   * 从对话萃取用户语义标签（非流式 JSON）
   * 标签描述用户身份特征/偏好/场景/关注点，写入 Contact.tags 供画像与后期分析
   */
  async generateUserTags(ctx: CopilotContext): Promise<string[]> {
    const resolved = await this.agentResolver.resolve('contact_tags');
    const { apiUrl, apiKey, model, thinkingParam: thinking } = resolved;
    if (!apiUrl || !apiKey) return [];

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const res = await fetch(`${apiUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'system',
              content: this.withPersona(this.buildTagPrompt(), resolved.personaPrompt),
            },
            { role: 'user', content: this.describeContext(ctx) },
          ],
          ...(thinking ? { thinking } : {}),
          response_format: { type: 'json_object' },
          temperature: resolved.temperature ?? 0.5,
          max_tokens: 1000, // 推理型模型思考也耗 token
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`LLM ${res.status}`);
      const data = await res.json();
      const content = data.choices?.[0]?.message?.content;
      if (!content) throw new Error('空响应');
      // 出参契约（shared）：逐项过滤 / 截断 / 空数组收敛于 schema
      return parseCopilotUserTags(JSON.parse(content)) ?? [];
    } catch (err: any) {
      this.logger.warn(`用户标签生成失败: ${err.message}`);
      return [];
    } finally {
      clearTimeout(timeout);
    }
  }

  private buildTagPrompt(): string {
    return `你是用户画像分析助手。根据销售提供的客户画像与对话，萃取 3-6 个描述该用户的语义化标签。

## 要求
- 标签描述用户的身份特征、生活方式、偏好、购买场景、关注点等
- 每个标签 2-6 个字的短语（如：咖啡爱好者、注重品质、送礼场景、新手妈妈、性价比敏感）
- 依据充分才生成，不要臆测
- 只返回 JSON：{"tags":["标签1","标签2"]}
- 无法判断时返回 {"tags":[]}`;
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
  ): string {
    const persona = STRATEGY_PERSONA[strategy] || STRATEGY_PERSONA.A_RATIONAL;
    const knowledgeSection = knowledgeText ? `\n${knowledgeText}` : '';
    return `你是企业微信里的销售助手，正在为销售生成一条发给客户的辅助话术。

## 你的策略
${persona}

## 可推荐的产品
${productsText}${knowledgeSection}

## 要求
- 只输出发给客户的话术正文（纯文本，不要 JSON、不要解释、不要引号包裹）
- 2-4 句话，适合微信聊天，友好专业
- 只推荐上方目录中的产品，不编造产品或价格
- 直接输出话术，不要任何前缀`;
  }

  /**
   * 复购跟进话术（非流式单条）——F7 任务引擎：任务到期后销售点击生成
   * 场景是主动触达（非响应咨询），独立于 3 策略链路
   */
  async generateFollowupText(
    ctx: CopilotContext,
    task: { productName?: string | null; daysSinceFulfilled?: number },
    knowledgeText?: string,
  ): Promise<string> {
    const resolved = await this.agentResolver.resolve('copilot_copy');
    const { apiUrl, apiKey, model, thinkingParam: thinking } = resolved;
    if (!apiUrl || !apiKey) throw new Error('LLM 未配置');

    const productsText = await this.loadProductsText();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(`${apiUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'system',
              content: this.withPersona(
                this.buildFollowupPrompt(productsText, knowledgeText),
                resolved.personaPrompt,
              ),
            },
            {
              role: 'user',
              content: [
                this.describeContext(ctx),
                task.productName
                  ? `跟进背景：客户约 ${task.daysSinceFulfilled ?? '?'} 天前购买了「${task.productName}」，现在进入复用/空瓶期`
                  : '跟进背景：客户此前有过成交，现在做复购关怀',
              ].join('\n\n'),
            },
          ],
          ...(thinking ? { thinking } : {}),
          temperature: resolved.temperature ?? 0.8,
          max_tokens: 300,
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`LLM ${res.status}`);
      const data = await res.json();
      const content = data.choices?.[0]?.message?.content?.trim();
      if (!content) throw new Error('空响应');
      return content;
    } finally {
      clearTimeout(timeout);
    }
  }

  private buildFollowupPrompt(productsText: string, knowledgeText?: string): string {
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
