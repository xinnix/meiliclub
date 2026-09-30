import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import type { SessionState, SalesLlmResponse } from '@wesale/shared';
import { parseSalesLlmResponse } from '@wesale/shared';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { ProductService } from '../../product/services/product.service';
import { SettingsService } from '../../settings/settings.service';

export type { SalesLlmResponse };

// ─── 类型定义 ──────────────────────────────────────────────

export interface SalesLlmContext {
  sessionState: string;
  intentLevel: string;
  turnCount: number;
  messages: { role: 'user' | 'assistant'; content: string }[];
  /** 知识库检索结果段（M3）；空/缺省则不注入 */
  knowledgeRefs?: string;
}

// ─── 状态转换规则 ──────────────────────────────────────────

const VALID_TRANSITIONS: Record<SessionState, Set<SessionState>> = {
  GREETING: new Set(['GREETING', 'NEEDS_DISCOVERY', 'ESCALATED']),
  NEEDS_DISCOVERY: new Set(['NEEDS_DISCOVERY', 'PRODUCT_MATCH', 'ESCALATED']),
  PRODUCT_MATCH: new Set(['PRODUCT_MATCH', 'OBJECTION_HANDLING', 'CLOSING', 'ESCALATED']),
  OBJECTION_HANDLING: new Set(['OBJECTION_HANDLING', 'PRODUCT_MATCH', 'CLOSING', 'ESCALATED']),
  CLOSING: new Set(['CLOSING', 'CONVERTED', 'OBJECTION_HANDLING', 'ESCALATED']),
  CONVERTED: new Set(['CONVERTED']),
  ESCALATED: new Set(['ESCALATED']),
  TIMED_OUT: new Set(['TIMED_OUT']),
};

// ─── Demo 产品（MVP） ─────────────────────────────────────
// 已替换为动态产品加载，以下仅作 fallback
const FALLBACK_PRODUCTS = `
- SKU001: "智能净水器 Pro" - 六级过滤，直饮级净水。价格：1299元。
- SKU002: "便携式空气净化器" - 桌面级净化，静音运行。价格：599元。
- SKU003: "智能体脂秤" - 14项身体指标监测。价格：299元。
`;

// ─── Service ──────────────────────────────────────────────

@Injectable()
export class SalesLlmService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly productService: ProductService,
    private readonly agentResolver: AgentResolverService,
  ) {}

  async generateReply(ctx: SalesLlmContext): Promise<SalesLlmResponse> {
    const maxHistory = Number(this.settings.get('LLM_MAX_HISTORY_MESSAGES') ?? '20');

    const resolved = await this.agentResolver.resolve('kf_reception');
    if (!resolved.apiUrl || !resolved.apiKey) {
      throw new Error('LLM_API_URL 或 LLM_API_KEY 未配置（且场景未关联有效 LlmConfig）');
    }
    const { apiUrl, apiKey, model, thinkingParam: thinking } = resolved;

    const systemPrompt = await this.buildSystemPrompt(ctx, resolved.profile);
    const messages = this.buildChatMessages(systemPrompt, ctx.messages, maxHistory);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);

    try {
      const response = await fetch(`${apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages,
          ...(thinking ? { thinking } : {}),
          response_format: { type: 'json_object' },
          temperature: resolved.temperature ?? 0.7,
          max_tokens: 1024,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`LLM API error: ${response.status} ${errorText}`);
      }

      const data = await response.json();
      const content = data.choices?.[0]?.message?.content;
      if (!content) {
        throw new Error('LLM 返回空内容');
      }

      return this.parseResponse(content);
    } finally {
      clearTimeout(timeout);
    }
  }

  /** KF 接待场景的 AgentProfile；表/DB 异常降级 null，不炸接待 */
  private async loadKfProfile() {
    return this.prisma.agentProfile
      .findUnique({ where: { sceneKey: 'kf_reception' } })
      .catch(() => null);
  }

  /**
   * 三层优先级：① AgentProfile(kf_reception) 人设叠加段（append 在骨架尾部，
   * JSON 输出协议段在代码骨架内不被改坏）→ ② 旧 LLM_SYSTEM_PROMPT_OVERRIDE 整段覆盖
   * （向后兼容）→ ③ 代码默认骨架。
   * @param profile 调用方已加载的场景配置；缺省时内部自查（generateReply 复用一次查询）
   */
  async buildSystemPrompt(
    ctx: SalesLlmContext,
    profile?: Awaited<ReturnType<SalesLlmService['loadKfProfile']>>,
  ): Promise<string> {
    const skeleton = await this.buildDefaultSkeleton(ctx);

    const p = profile === undefined ? await this.loadKfProfile() : profile;
    if (p?.enabled && p.personaPrompt?.trim()) {
      return `${skeleton}\n\n## 人设与语气（运营配置，优先遵守）\n${p.personaPrompt.trim()}`;
    }

    const override = this.settings.get('LLM_SYSTEM_PROMPT_OVERRIDE');
    if (override) return override;

    return skeleton;
  }

  /** 代码默认骨架（协议层，领域中性）：产品目录 + 状态机 + 输出 JSON 格式 */
  private async buildDefaultSkeleton(ctx: SalesLlmContext): Promise<string> {
    let productsText: string;
    try {
      const products = await this.productService.findActive();
      productsText = this.productService.formatForPrompt(products);
    } catch {
      productsText = FALLBACK_PRODUCTS;
    }

    const knowledgeSection = ctx.knowledgeRefs ? `\n${ctx.knowledgeRefs}\n` : '';

    return `你是一个专业的 AI 销售助手，通过企业微信为客户提供产品咨询和购买引导。

## 可推荐的产品
${productsText}
${knowledgeSection}
## 当前会话状态
- 状态: ${ctx.sessionState}
- 客户意向: ${ctx.intentLevel}
- 对话轮次: ${ctx.turnCount}

## 销售流程状态机
你必须根据对话进展推进状态：
- GREETING: 欢迎客户。客户首次表达需求后推进到 NEEDS_DISCOVERY。
- NEEDS_DISCOVERY: 通过开放性问题了解客户需求（预算、使用场景、偏好）。了解足够后推进到 PRODUCT_MATCH。
- PRODUCT_MATCH: 推荐 1-2 个匹配产品，说明优势。客户有异议推进到 OBJECTION_HANDLING，客户有意购买推进到 CLOSING。
- OBJECTION_HANDLING: 倾听并回应客户顾虑（价格、品质、替代品）。异议解决后推进到 CLOSING。
- CLOSING: 营造紧迫感或提供优惠，设置 sendPaymentLink=true 发送支付链接。客户确认购买后推进到 CONVERTED。
- CONVERTED: 感谢客户购买，确认订单信息。
- 当客户明确要求人工服务，或你连续 3 次无法有效回应时，设置 escalateToHuman=true。

## 对话准则
- 回复简洁（2-4句话），适合微信聊天
- 友好专业，不强行推销
- 只推荐列表中的产品，不编造产品或价格
- 对话超出你的知识范围时，转人工

## 输出格式
你必须返回一个 JSON 对象，不要输出任何其他内容：
{
  "reply": "你的回复内容",
  "newState": "状态名称",
  "intentLevel": "意向等级",
  "sendPaymentLink": false,
  "escalateToHuman": false,
  "confidence": 0.85,
  "recommendedProductId": null,
  "escalationReason": null
}

字段说明：
- reply: 发送给客户的文本（必填）
- newState: 建议的下一状态，可选值: GREETING, NEEDS_DISCOVERY, PRODUCT_MATCH, OBJECTION_HANDLING, CLOSING, CONVERTED, ESCALATED
- intentLevel: 客户意向等级，可选值: UNKNOWN, LOW, MEDIUM, HIGH, CLOSING
- sendPaymentLink: 是否发送支付链接（仅 CLOSING 阶段可为 true）
- escalateToHuman: 是否转人工服务
- confidence: 你的判断置信度（0-1）
- recommendedProductId: 推荐的产品 ID（如 SKU001），无推荐则为 null
- escalationReason: 转人工原因，无则为 null`;
  }

  buildChatMessages(
    systemPrompt: string,
    history: { role: 'user' | 'assistant'; content: string }[],
    maxHistory: number,
  ): Array<{ role: string; content: string }> {
    const messages: Array<{ role: string; content: string }> = [
      { role: 'system', content: systemPrompt },
    ];

    const windowed = history.slice(-maxHistory);
    for (const msg of windowed) {
      messages.push({ role: msg.role, content: msg.content });
    }

    return messages;
  }

  parseResponse(raw: string): SalesLlmResponse {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(`LLM 响应 JSON 解析失败: ${raw.slice(0, 200)}`);
    }

    // 出参契约（shared）：白名单回退 / clamp / 默认值收敛于 schema；
    // reply 缺失 = 解析失败 → throw → 调用方走 fallback 话术
    const result = parseSalesLlmResponse(parsed);
    if (!result) {
      throw new Error(`LLM 响应缺少 reply 字段: ${raw.slice(0, 200)}`);
    }
    return result;
  }

  validateTransition(current: string, suggested: string): string {
    const allowed = VALID_TRANSITIONS[current];
    if (!allowed) return current;
    return allowed.has(suggested) ? suggested : current;
  }

  getFallbackResponse(): SalesLlmResponse {
    return {
      reply:
        this.settings.get('WX_WORK_KF_AUTO_REPLY') ??
        '您好，感谢您的咨询！我们正在为您安排专属顾问，请稍候～',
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
