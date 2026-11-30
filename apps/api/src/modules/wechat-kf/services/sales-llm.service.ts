import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import type { SalesLlmResponse } from '@meiliclub/shared';
import { parseSalesLlmResponse } from '@meiliclub/shared';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { IndustryContextService } from '../../../shared/services/industry-context.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import type { LlmTraceMeta } from '../../../shared/services/llm-client.service';
import { ProductService } from '../../product/services/product.service';
import { SettingsService } from '../../settings/settings.service';
import { formatStyleProfileSection } from '../../style-training/services/style-example.service';
import { validateSessionTransition } from '../../conversation/services/conversation-state.service';

export type { SalesLlmResponse };

// ─── 类型定义 ──────────────────────────────────────────────

export interface SalesLlmContext {
  sessionState: string;
  intentLevel: string;
  turnCount: number;
  messages: { role: 'user' | 'assistant'; content: string; sendTime?: Date }[];
  /** 知识库检索结果段（M3）；空/缺省则不注入 */
  knowledgeRefs?: string;
  /** 示例话术段（语气学习 few-shot，styleRefs 由引擎检索产出）；空/缺省则不注入 */
  styleRefs?: string;
  /** 客户画像段落（长期记忆，customer_profile 场景产物）；空/缺省则不注入 */
  profileSummary?: string;
  /** 客户记忆卡段（结构化长期记忆，ContactMemory 渲染产物，禁忌置顶带短 ID）；空/缺省则不注入 */
  memorySection?: string;
  /** 通道附加段（KF 当前用于人工超时回收的接续说明，C2-1；与 ConversationTurnInput.extraContext 同语义）；空/缺省则不注入 */
  extraContext?: string;
  /** 用量埋点元数据（调用方传 traceId/refType/refId；sceneKey/llmConfigId 本服务内部补齐） */
  trace?: LlmTraceMeta;
}

// ─── 商品目录兜底（领域中性） ─────────────────────────────
// 商品加载失败时不得编造产品/价格（领域残留审查项，vision §25.6）
const FALLBACK_PRODUCTS =
  '（商品目录暂不可用——请告知客户商品信息稍后提供，严禁编造产品、价格或功效）';

// ─── Service ──────────────────────────────────────────────

@Injectable()
export class SalesLlmService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly productService: ProductService,
    private readonly agentResolver: AgentResolverService,
    private readonly industryContext: IndustryContextService,
    private readonly llmClient: LlmClientService,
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

    const content = await this.llmClient.chatJson({
      messages,
      model,
      temperature: resolved.temperature ?? 0.7,
      maxTokens: 2048,
      timeoutMs: 15_000,
      apiUrl,
      apiKey,
      thinkingParam: thinking,
      trace: { ...ctx.trace, sceneKey: 'kf_reception', llmConfigId: resolved.llmConfigId },
    });

    return this.parseResponse(content);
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
   * 语气画像（styleProfile，style_analysis 批次产物）插在画像/记忆卡段之后、协议段之前（代码层序控制，
   * 不依赖自由文本顺序）。
   * @param profile 调用方已加载的场景配置；缺省时内部自查（generateReply 复用一次查询）
   */
  async buildSystemPrompt(
    ctx: SalesLlmContext,
    profile?: Awaited<ReturnType<SalesLlmService['loadKfProfile']>>,
  ): Promise<string> {
    const p = profile === undefined ? await this.loadKfProfile() : profile;
    const skeleton = await this.buildDefaultSkeleton(
      ctx,
      formatStyleProfileSection(p?.styleProfile),
    );

    if (p?.enabled && p.personaPrompt?.trim()) {
      return `${skeleton}\n\n## 人设与语气（运营配置，优先遵守）\n${p.personaPrompt.trim()}`;
    }

    const override = this.settings.get('LLM_SYSTEM_PROMPT_OVERRIDE');
    if (override) return override;

    return skeleton;
  }

  /** KF 销售接待骨架（领域特定）：产品目录 + 销售状态机 + 输出 JSON 格式（mall 导购骨架另建） */
  private async buildDefaultSkeleton(
    ctx: SalesLlmContext,
    styleProfileSection = '',
  ): Promise<string> {
    let productsText: string;
    try {
      const products = await this.productService.findActive();
      productsText = this.productService.formatForPrompt(products);
    } catch {
      productsText = FALLBACK_PRODUCTS;
    }

    const knowledgeSection = ctx.knowledgeRefs ? `\n${ctx.knowledgeRefs}\n` : '';
    // 领域语境段（行业包 INDUSTRY_CONTEXT；层序：骨架 → 领域语境 → 知识检索 → 画像 → 语气风格/示例话术 → 人设）
    const industryRaw = this.industryContext.getSection();
    const industrySection = industryRaw ? `\n${industryRaw}\n` : '';
    // 客户画像段（长期记忆）：空/缺省时为空串，prompt 其余部分逐字节不变（向后兼容）
    const profileSection = ctx.profileSummary?.trim()
      ? `\n## 客户画像（长期记忆，越近的事件权重越大；回答偏好/禁忌/历史消费类问题时优先参考）\n${ctx.profileSummary.trim()}\n`
      : '';
    // 客户记忆卡段（结构化长期记忆）：空/缺省时为空串（向后兼容）
    const memoryCardSection = ctx.memorySection?.trim()
      ? `\n## 客户记忆卡（结构化长期记忆；回复涉及这些主题时优先参考并在合适时自然印证；[ID] 供内部归因引用）\n${ctx.memorySection.trim()}\n## 「禁忌」类必须严格遵守；标注（待确认）且涉及健康/安全时，先向客户求证再下结论\n`
      : '';
    // 示例话术段（语气学习 few-shot 检索产物）：空/缺省时为空串（向后兼容）
    const styleExampleSection = ctx.styleRefs?.trim() ? `\n${ctx.styleRefs.trim()}\n` : '';
    // 通道附加段（C2-1 回收接续等）：空/缺省时为空串（向后兼容）；位于知识段之后、协议段之前
    const extraSection = ctx.extraContext?.trim() ? `\n${ctx.extraContext.trim()}\n` : '';

    return `你是一个专业的 AI 销售助手，通过企业微信为客户提供产品咨询和购买引导。

## 可推荐的产品
${productsText}
${industrySection}${knowledgeSection}${extraSection}${profileSection}${memoryCardSection}${styleProfileSection}${styleExampleSection}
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
- 转人工判断（设置 escalateToHuman=true 的时机）：仅以客户最新一条消息为准——最新消息明确要求人工/真人服务、表达不满或不耐烦，或你连续 2-3 次无法有效回应或解决当前问题，或当前问题超出你的知识与权限范围。历史轮次中已提出且已转接过人工的诉求（如对话出现过「已为您转接」），不代表当前消息仍需转人工；客户当前只是普通咨询/查询时一律不转。判断转人工时在 escalationReason 写明原因（须引用当前消息内容）。

## 对话准则
- 长度跟内容走：默认一句话答完（简单确认、单点问题、查询结果，几个字到二十几个字都行），只有客户一次问了多件事、需要解释原理或步骤、或处理异议时才展开，最多 3-4 句
- 像真人客服随手回微信，不像机器人广播：不写「您好/亲/很高兴为您服务」式开场，不写「希望对您有帮助/有问题随时找我/祝您」式收尾，不总结复述刚说过的话，不在一条回复里罗列编号条目（除非在对比多个产品）；客户话越短你越要短，连续几轮长短要有变化
- 友好专业，不强行推销
- 只推荐列表中的产品，不编造产品或价格
- 推荐默认用文字进行（1-2 个匹配产品、说明优势），sendPaymentLink 仅在客户明确表达购买意愿（要买这款/确认下单/要购买链接）时才设 true；探需和推荐阶段不急于发支付卡片（支付卡由 CLOSING 把关，slug 错只会建单失败降级文本而非发错卡，故不另设硬闸）
- recommendedProductId 只能填客户明确指名要买的那款商品（从目录原样复制其 slug）；客户未指名具体商品时填 null，禁止替客户选品
- 优先自己解决客户问题，不要过早把客户推给人工
- 积分余额、订单、物流等动态数据必须调用工具实时查询后回答，不要引用历史对话中的旧数据
- 回复文本中禁止出现「帮您转人工」「为您转接」等承诺字样，除非你本次真的设置了 escalateToHuman=true（说了转却没转会让客户干等）。即使历史对话中曾说过「帮您转人工」，也不要重复该承诺；客户重提需要人工处理的诉求时，直接设置 escalateToHuman=true 走真实转接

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
- recommendedProductId: 客户明确指名要买的商品 slug（从「可推荐的产品」目录原样复制），客户未指名时为 null，禁止自行挑选
- escalationReason: 转人工原因，无则为 null`;
  }

  buildChatMessages(
    systemPrompt: string,
    history: { role: 'user' | 'assistant'; content: string; sendTime?: Date }[],
    maxHistory: number,
  ): Array<{ role: string; content: string }> {
    const messages: Array<{ role: string; content: string }> = [
      { role: 'system', content: systemPrompt },
    ];

    const windowed = history.slice(-maxHistory);
    for (const msg of windowed) {
      // 时间前缀是 LLM 区分久远旧问题与当前话题的唯一依据（无时间时 LLM 会把数小时前的
      // 未回复消息当最近话题接——2026-10-16 实测「哈喽」被历史里三连问山椒素带偏）
      const label = msg.sendTime ? `[${historyTimeLabel(msg.sendTime)}] ` : '';
      messages.push({ role: msg.role, content: `${label}${msg.content}` });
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

  /** 状态机白名单已上移 conversation 模块（S2），此处委托保持既有调用面不变 */
  validateTransition(current: string, suggested: string): string {
    return validateSessionTransition(current, suggested);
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

/** 历史消息时间标签（北京时间，分钟精度）：LLM 唯一的时间感知来源，区分久远旧问题与当前话题 */
function historyTimeLabel(d: Date): string {
  const p = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .formatToParts(d)
    .reduce<Record<string, string>>((acc, x) => ((acc[x.type] = x.value), acc), {});
  return `${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
