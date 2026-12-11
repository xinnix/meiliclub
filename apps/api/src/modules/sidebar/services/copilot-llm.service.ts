import { Injectable, Logger } from '@nestjs/common';
import type { CopilotIntentAnalysis } from '@meiliclub/shared';
import { parseCopilotIntent } from '@meiliclub/shared';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { IndustryContextService } from '../../../shared/services/industry-context.service';
import { LlmClientService, type LlmTraceMeta } from '../../../shared/services/llm-client.service';
import { ProductService } from '../../product/services/product.service';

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

/**
 * 合并生成输出协议的两个行首标记（prompt 与分段器共用，不两处写死）。
 * 选【】包尖括号：中文正文里不会自然出现，且与话术口吻无交集。
 */
export const ASSIST_BRIEF_MARK = '【判断】';
export const ASSIST_TALK_MARK = '【话术】';

const STRATEGY_PERSONA: Record<string, string> = {
  AUTO: '策略 AUTO（自主定打法）：不预设策略，由你根据她的意图、情绪与信任状态自主决定这一轮打法。底线：紧迫感必须真实，禁止编造稀缺或倒计时；遵守记忆里的禁忌，绝不推荐冲突产品。',
  A_RATIONAL:
    '策略 A（理性/科普）：以专业、可信的口吻讲清产品成分、原理、适用人群与功效依据，用事实消除疑虑，不夸张不煽情。',
  B_EMOTIONAL:
    '策略 B（感性/逼单）：以温暖、有感染力的口吻唤起情感共鸣，结合限时优惠与稀缺性营造适度紧迫感，推动临门一脚，但不过度施压。',
  C_UPSELL:
    '策略 C（搭售/升级）：在满足当前需求的基础上，自然引入搭配使用效果更好的关联产品，或引导升级到更合适的方案/套餐。',
};

/**
 * 档位（对话动作）：persona 的唯一真源。
 * 与旧策略的关键差别：「稳住」在 B_EMOTIONAL 的 persona 下根本生成不出来——
 * 那份 persona 里写着「营造紧迫感、推动临门一脚」，与「不报价不催」直接冲突。
 * 所以档位必须是 persona 轴，strategy 只留作归因标签（报表口径连续）。
 */
export const COPILOT_GEARS = ['STEADY', 'CLARIFY', 'ADVANCE', 'UPSELL'] as const;
export type CopilotGear = (typeof COPILOT_GEARS)[number];

const GEAR_PERSONA: Record<CopilotGear, string> = {
  STEADY:
    '目标=降低戒备，本轮不推进成交。绝不报价、不给优惠、不给时限、不促单。只做三件事：①复述确认她的顾虑 ②给一条可验证的依据（检测报告/成分表/官方说明） ③给她一个不用现在决定的台阶。',
  CLARIFY:
    '目标=用事实建立信任。讲成分、原理、检测数据与同类对比，不施压不催单。结尾可以给一个低成本下一步（看成分表、领小样、先试一支）。',
  ADVANCE:
    '目标=促成下单。给一个具体且真实可查的理由（会员价/库存/季节窗口）和一个明确动作（我给您留一瓶）。紧迫感必须真实，禁止编造稀缺或倒计时。',
  UPSELL:
    '策略 C（搭售/升级）：在满足当前需求的基础上，自然引入搭配使用效果更好的关联产品，或引导升级到更合适的方案/套餐。',
};

/** 档位 → 归因 strategy（与前端 lib/gear.ts 同表；稳住/推进都落 B_EMOTIONAL） */
export const GEAR_TO_STRATEGY: Record<CopilotGear, string> = {
  STEADY: 'B_EMOTIONAL',
  CLARIFY: 'A_RATIONAL',
  ADVANCE: 'B_EMOTIONAL',
  UPSELL: 'C_UPSELL',
};

/** 档位 persona（未传 gear 时返回 null，走旧 strategy persona） */
export function gearPersona(gear?: string | null): string | null {
  if (!gear || !COPILOT_GEARS.includes(gear as CopilotGear)) return null;
  return GEAR_PERSONA[gear as CopilotGear];
}

/**
 * 理性↔感性风格倾向（旧滑杆 tone 0-100，仅 legacy 路径使用）。
 * 前端已不再传 tone：档位（gear）取代了它——有了「稳住/说清/推进」三个动作，
 * 「几成理性」就是第二根多余的轴。保留此函数仅为不带 gear 的旧客户端兼容。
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
    private readonly productService: ProductService,
    private readonly agentResolver: AgentResolverService,
    private readonly industryContext: IndustryContextService,
    private readonly llmClient: LlmClientService,
  ) {}

  /**
   * 内部分析调用的连接（不走 AgentProfile 场景配置）：
   * 全局默认 = 平台参数「对话默认接入」，经 AgentResolver 单源解析（含历史全局键兜底）。
   */
  private async getLlmConfig() {
    const conn = await this.agentResolver.resolveDefaultConnection();
    return {
      apiUrl: conn?.apiUrl,
      apiKey: conn?.apiKey,
      model: conn?.model ?? 'deepseek-chat',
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
  async isConfigured(): Promise<boolean> {
    const { apiUrl, apiKey } = await this.getLlmConfig();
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
    const { apiUrl, apiKey, model } = await this.getLlmConfig();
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
    gear?: string,
  ): AsyncGenerator<string> {
    const resolved = await this.agentResolver.resolve('copilot_copy');
    const { apiUrl, apiKey, model, thinkingParam: thinking } = resolved;
    if (!apiUrl || !apiKey) throw new Error('LLM 未配置');

    const productsText = await this.loadProductsText();
    // 流式调用无内部超时，跟随调用方 signal（SSE 客户端断开 → abort）
    yield* this.llmClient.chatStream({
      systemPrompt: this.withPersona(
        this.withIndustry(
          this.buildStrategyPrompt(strategy, productsText, knowledgeText, tone, gear),
        ),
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

  /**
   * 合并生成（一次流式调用出两半）：给销售看的判断 + 发给客户的话术。
   * 输出协议靠行首标记分段（ASSIST_BRIEF_MARK / ASSIST_TALK_MARK），
   * 分段器在 CopilotGenerateService 侧（本层只管出 prompt 与吐原始 delta）。
   * 不用 response_format：与流式组合拖垮 TTFT（同 streamStrategy）。
   */
  async *streamAssist(
    strategy: string,
    ctx: CopilotContext,
    intentText: string,
    signal?: AbortSignal,
    knowledgeText?: string,
    trace?: LlmTraceMeta,
    gear?: string,
  ): AsyncGenerator<string> {
    const resolved = await this.agentResolver.resolve('copilot_copy');
    const { apiUrl, apiKey, model, thinkingParam: thinking } = resolved;
    if (!apiUrl || !apiKey) throw new Error('LLM 未配置');

    const productsText = await this.loadProductsText();
    yield* this.llmClient.chatStream({
      systemPrompt: this.withPersona(
        this.withIndustry(
          this.buildAssistPrompt(strategy, productsText, knowledgeText, gear, intentText),
        ),
        resolved.personaPrompt,
      ),
      userContent: this.describeContext(ctx),
      model,
      thinkingParam: thinking,
      temperature: resolved.temperature ?? 0.7,
      // 两半输出比单话术长（判断 ≤80 字 + 话术最多 3-4 句）；400 会掐断在标记之前
      maxTokens: 700,
      apiUrl,
      apiKey,
      signal,
      trace: {
        ...trace,
        sceneKey: 'copilot_copy',
        llmConfigId: resolved.llmConfigId,
        props: { sub: 'assist' },
      },
    });
  }

  // ─── prompt 构造 ───────────────────────────────────────

  private async loadProductsText(): Promise<string> {
    try {
      // 员工侧话术目录：营销辅助品（marketingOnly）照旧可见，员工要拿它做营销
      const products = await this.productService.findActive({ includeMarketingOnly: true });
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
      // recentMessages 是新→旧（sidebar-profile 按 createdAt desc 排），取头部才是「最近」
      const convo = ctx.recentMessages
        .slice(0, 6)
        .reverse()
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
- 标尺：0=毫无、0.5=中等、1=极强；三维独立判断，有明确对话证据才偏离 0.5，禁止三维一律填 0.5

## 推送建议（pushHint）
- 判断此刻是否适合顺手推一张商品卡或优惠券：复购窗口、价格犹豫（配券）、咨询后意向明确等场景适合；投诉/退货/禁忌/安全顾虑场景一律 null
- type: "PRODUCT"=建议推商品卡，"COUPON"=建议推优惠券，null=不建议
- reason: 一句话理由，不超过 20 字

只返回 JSON，不要其他内容：
{"category":"GENERAL","psychology":{"anxiety":0.5,"priceSensitivity":0.5,"trust":0.5},"pushHint":{"type":null,"reason":""}}`;
  }

  private buildStrategyPrompt(
    strategy: string,
    productsText: string,
    knowledgeText?: string,
    tone?: number,
    gear?: string,
  ): string {
    // gear 优先：档位 persona 完全替换旧策略 persona（两者目标冲突，不能叠加）
    const persona = gearPersona(gear) ?? STRATEGY_PERSONA[strategy] ?? STRATEGY_PERSONA.A_RATIONAL;
    // 旧滑杆风格倾向：仅 legacy（无 gear）的 A/B 注入
    const directive =
      !gearPersona(gear) &&
      (strategy === 'A_RATIONAL' || strategy === 'B_EMOTIONAL') &&
      tone !== undefined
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
- 长度跟内容走：默认 1-2 句（确认、单点回复就该这么短），只有客户问了多件事或需要解释、处理异议时才 3-4 句
- 像真人销售随手发微信，友好专业：口语化、不罗列编号、不写「希望/祝您」式客套收尾；客户话越短你越要短，长短要有变化
- 只推荐上方目录中的产品，不编造产品或价格
- 直接输出话术，不要任何前缀`;
  }

  /**
   * 合并生成 prompt：一次输出【判断】+【话术】两段。
   * 判断段是给销售看的策略概述（替代前端 9 条写死文案），话术段遵守策略 persona。
   * 读数（intentText）只当校准输入，明确要求不抄数字进正文——销售要看的是人话不是 0.6。
   */
  private buildAssistPrompt(
    strategy: string,
    productsText: string,
    knowledgeText: string | undefined,
    gear: string | undefined,
    intentText: string,
  ): string {
    const persona = gearPersona(gear) ?? STRATEGY_PERSONA[strategy] ?? STRATEGY_PERSONA.A_RATIONAL;
    const knowledgeSection = knowledgeText ? `\n${knowledgeText}` : '';
    return `你是企业微信里的销售助手。同一轮里先给出「给销售看的判断」，再给出「发给客户的话术」，严格按下面两行标记输出：

${ASSIST_BRIEF_MARK}<给销售的策略概述：先用半句点出她此刻的情绪或状态（在急/在犹豫/在比价/已放心等，从对话里读出来），再直指这一轮该做什么；40-80 字，说人话>
${ASSIST_TALK_MARK}<发给客户的话术正文：默认 1-2 句，客户问了多件事或需要解释、处理异议时才 3-4 句；像真人发微信，不客套收尾、不罗列编号>

## 当前读数（由上一轮分析得到，只用于校准判断，不要把数字或枚举名抄进输出）
${intentText}

## 话术部分的策略
${persona}

## 可推荐的产品
${productsText}${knowledgeSection}

## 要求
- 只输出上面两段，不要第三个小标题、不要 JSON、不要引号包裹、不要解释格式
- 判断段开头先解读她的情绪或状态，不要套模板词
- 判断段说人话（具体处境 + 这一步做什么），不复述客户原话、不列清单
- 只推荐上方目录中的产品，不编造产品或价格`;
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
      thinkingParam: thinking ?? { type: 'disabled' },
      temperature: resolved.temperature ?? 0.8,
      // 非流式单条且预算紧：thinking 开启时推理耗尽 maxTokens → content 空（实测 2026-11-10，
      // 与 kf_intent 同坑同修法：profile 未显式开启则默认关；800 给话术留足余量）
      maxTokens: 800,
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
- 默认 1-2 句、最多 3 句：先一句关怀使用感受（如"用得怎么样啦"），再自然带出续购/搭配理由；像熟人随手发微信，不写客套收尾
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
- 默认 1-2 句、最多 3 句，围绕任务意图自然展开（如关怀近况、提醒事项、邀约沟通），不生硬；像熟人随手发微信，不写客套收尾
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
