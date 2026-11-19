import { Injectable, Logger } from '@nestjs/common';
import {
  type AssistantTurn,
  type ConversationEngineDeps,
  type ConversationTurnInput,
} from '../types';
import type { KfIntentResult } from '../services/kf-intent.types';
import {
  hasProductCardEvidence,
  type ProductCardEvidenceMessage,
} from '../services/product-card-evidence';

/**
 * 会话引擎——通道无关的对话判定内核（S2 自 WechatKfService.executeAutoReply 行为等价抽取）：
 * 意图语义归一 → 知识检索 → 受限工具循环/单次生成（三级降级链）→ 状态机校验 → 合规判定。
 * 纯判定零对外 I/O：不发送任何消息、不写库；发送/落库/状态回写全归通道适配器
 * （KF=WechatKfService.executeAutoReply 残余段；mall=assistant 模块 MallAssistantService）。
 *
 * 协议保留区（PRD P1，不可配置绕过）：降级链顺序、状态机白名单、合规拦截机制在本类硬编码。
 */
@Injectable()
export class ConversationEngine {
  private readonly logger = new Logger(ConversationEngine.name);

  constructor(private readonly deps: ConversationEngineDeps) {}

  async execute(input: ConversationTurnInput): Promise<AssistantTurn> {
    // 1. 前置意图语义归一（无 route 时直走生成——mall v1 无分类）
    const short = this.normalizeRoute(input.route, input.salesCardAlreadySent, input.messages);
    if (short) {
      return {
        kind: short.kind,
        reply: '',
        newState: input.state as AssistantTurn['newState'],
        intentLevel: input.intentLevel,
        confidence: short.confidence,
        escalateToHuman: short.kind === 'escalate',
        escalationReason: short.escalationReason,
        sendPaymentLink: false,
        references: [],
        knowledgeHits: [],
        toolCalls: [],
        toolTrace: [],
        degradedFromTools: false,
        complianceBlocked: false,
      };
    }

    // 2. 知识检索 + 示例话术检索：以最近一条用户消息为 query（可被适配器覆盖，如 mall 拼页面商品名），失败降级为空
    const lastUserMsg = [...input.messages].reverse().find((m) => m.role === 'user');
    const query = input.retrievalQueryOverride ?? lastUserMsg?.content ?? '';
    const knowledgeHits = await this.deps.knowledge.retrieve(query).catch(() => []);
    const knowledgeRefs = this.deps.knowledge.formatForPrompt(knowledgeHits) || undefined;
    // 语气学习 few-shot：deps 未提供（mall）或检索失败均不注入
    const styleRefs = this.deps.style
      ? await this.deps.style
          .retrieve(query)
          .then((hits) => this.deps.style!.formatForPrompt(hits) || undefined)
          .catch(() => undefined)
      : undefined;

    const genCtx = {
      sessionState: input.state,
      intentLevel: input.intentLevel,
      turnCount: input.turnCount,
      messages: input.messages,
      knowledgeRefs,
      styleRefs,
      profileSummary: input.profileSummary,
      memorySection: input.memorySection,
      extraContext: input.extraContext,
      trace: input.trace,
    };

    // 3. 三级降级链：工具循环 → 单次生成 → 固定兜底（顺序与失败语义协议化，不可配置）
    type AgentReply = Awaited<ReturnType<NonNullable<ConversationEngineDeps['agent']>['generate']>>;
    let response: AgentReply;
    let degradedFromTools = false;
    if (input.toolsEnabled && input.identity && this.deps.agent) {
      try {
        response = await this.deps.agent.generate(genCtx, input.identity, input.clamp);
      } catch (err: any) {
        this.logger.warn(`工具循环失败，回退单次生成: ${err.message}`);
        degradedFromTools = true;
        response = await this.singleGenerateWithFallback({
          ...genCtx,
          trace: { ...genCtx.trace, degradedFrom: 'tools_loop' },
        });
      }
    } else {
      response = await this.singleGenerateWithFallback(genCtx);
    }

    // 4. 状态机白名单校验
    const newState = this.deps.kernel.validateTransition(input.state, response.newState);

    // 5. 合规判定：命中 → reply 替换为兜底话术，由适配器转人工（与 escalateToHuman 同收敛语义）
    const compliance = this.deps.compliance.check(response.reply);
    let reply = response.reply;
    let escalationReason = response.escalationReason;
    let complianceBlocked = false;
    if (compliance.ok === false) {
      this.logger.warn(
        `合规拦截: words=[${compliance.words.join(',')}], reply=${response.reply.slice(0, 60)}`,
      );
      reply = this.deps.compliance.fallbackReply();
      escalationReason = `合规拦截: ${compliance.words.join(',')}`;
      complianceBlocked = true;
    }

    return {
      kind: 'generate',
      reply,
      newState: newState as AssistantTurn['newState'],
      intentLevel: response.intentLevel,
      confidence: response.confidence,
      escalateToHuman: response.escalateToHuman,
      escalationReason,
      sendPaymentLink: response.sendPaymentLink,
      recommendedProductId: response.recommendedProductId,
      references: response.references ?? [],
      knowledgeHits,
      toolCalls: (response as { toolCalls?: AssistantTurn['toolCalls'] }).toolCalls ?? [],
      toolTrace: (response as { toolTrace?: string[] }).toolTrace ?? [],
      degradedFromTools,
      complianceBlocked,
    };
  }

  /** 单次生成 → 固定兜底（降级链末两级；单次生成失败不向上传播） */
  private async singleGenerateWithFallback(
    ctx: Parameters<ConversationEngineDeps['kernel']['singleGenerate']>[0],
  ) {
    try {
      return await this.deps.kernel.singleGenerate(ctx);
    } catch (err: any) {
      this.logger.error(`LLM 调用失败，使用降级回复: ${err.message}`);
      return this.deps.kernel.fallbackResponse();
    }
  }

  /**
   * 前置意图路由的动作语义归一（行为等价自 executeAutoReply 的 switch 段）：
   * OFF_TOPIC → off_topic 固定话术短路；SALES 命中商品且本会话未发过卡且客户消息有该商品
   * 词汇证据 → product_card 短路（已发过/未命中商品/证据不足——客户提的是品类而 LLM 替客户
   * 指定到某一款——落回生成全流程先文字探需）；AFTERSALE/UNKNOWN → escalate。
   */
  private normalizeRoute(
    route: KfIntentResult | undefined,
    salesCardAlreadySent?: boolean,
    messages: ProductCardEvidenceMessage[] = [],
  ): { kind: AssistantTurn['kind']; confidence: number; escalationReason?: string } | null {
    if (!route) return null;
    switch (route.intent) {
      case 'OFF_TOPIC':
        return { kind: 'off_topic', confidence: route.confidence };
      case 'SALES':
        if (
          route.product &&
          salesCardAlreadySent !== true &&
          hasProductCardEvidence(route.product, messages)
        ) {
          return { kind: 'product_card', confidence: route.confidence };
        }
        return null;
      case 'AFTERSALE':
      case 'UNKNOWN':
        return {
          kind: 'escalate',
          confidence: route.confidence,
          escalationReason: `意图识别: ${route.intent}`,
        };
      default:
        return null;
    }
  }
}
