import { Injectable, Logger } from '@nestjs/common';
import type { KfPipelineDoc, KfPipelineStep, KfPathStep, PipelineTextSource } from '@wesale/shared';
import { KfPipelineDocSchema } from '@wesale/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../shared/services/redis.service';
import { SettingsService } from '../../settings/settings.service';
import { KnowledgeService } from '../../knowledge/services/knowledge.service';
import { Inject } from '@nestjs/common';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { ToolRegistryService } from '../../agent-runtime/services/tool-registry.service';
import { KfIntentService, KfIntentResult } from './kf-intent.service';
import { KfQueryFixService } from './kf-query-fix.service';
import { KfAgentService } from './kf-agent.service';
import { SalesLlmService, type SalesLlmResponse } from './sales-llm.service';
import type { LlmTraceMeta } from '../../../shared/services/llm-client.service';
import { KfReplyActionsService } from './kf-reply-actions.service';
import { ContactMemoryService } from '../../contact-memory/services/contact-memory.service';
import { KfComplianceService } from './kf-compliance.service';
import { hasProductCardEvidence } from '../../conversation/services/product-card-evidence';
import { KF_PACKAGE_ORDER_TOOL } from './kf-order.tools';
import { WechatKfApiService } from './kf-api.service';
import { KF_TOOL_REGISTRY } from '../kf-tokens';

/** 管线单轮运行上下文：base 由 WechatKfService 注入（协议层产物），其余由步骤逐步产出 */
export interface KfPipelineRunContext {
  openKfId: string;
  externalUserId: string;
  session: {
    id: string;
    contactId: string;
    state: string;
    intentLevel: string;
    turnCount: number;
    resetAt: Date | null;
    contact?: {
      profileSummary: string | null;
      memories?: { type: string; subject: string; content: string; status: string; id: string }[];
    } | null;
  };
  recentMessages: { role: 'user' | 'assistant'; content: string; sendTime?: Date }[];
  /** 用量埋点元数据（executeAutoReply 生成的 traceId 全链共享） */
  trace?: LlmTraceMeta;
  // ── 以下由步骤产出 ──
  route: KfIntentResult;
  fixedQuery?: string;
  knowledgeHits: Awaited<ReturnType<KnowledgeService['retrieve']>>;
  response?: SalesLlmResponse & { toolTrace?: string[] };
  validatedState?: string;
  /** escalate / offTopicReply / deliverReply 内 escalate → 本轮收敛，不再继续后续步骤 */
  shortCircuit: boolean;
  /** toolCall 步产出（outputKey → 工具结构化结果）；v1 仅审计可见，不注入 generate prompt（协议保留区） */
  stepOutputs: Record<string, unknown>;
}

/**
 * KF 接待管线执行器：解释 AgentPipeline.steps（shared KfPipelineDocSchema 契约），
 * 逐步分发到既有服务（Intent/QueryFix/Knowledge/Agent/SalesLlm/ReplyActions）。
 *
 * 设计边界（ROADMAP 2026-09-30 否决回应）：
 * - 企微状态闸门与上下文加载留在 WechatKfService（协议层，配置不可达）
 * - 出参 JSON 契约与 validateTransition 状态机内建于 generate/deliverReply/persistTurn（协议保留区步骤）
 * - 动作步 = KfReplyActionsService 方法一对一受控包装，执行顺序不拆给配置
 *
 * 降级语义：tryRun 的「加载/解析失败」落回硬编码路径（尚无对外副作用，安全）；
 * run 启动后异常向上传播到 executeAutoReply 外层 catch——不做中途落回（重放会重复发送）。
 */
@Injectable()
export class KfPipelineInterpreter {
  private readonly logger = new Logger(KfPipelineInterpreter.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly kfIntentService: KfIntentService,
    private readonly kfQueryFixService: KfQueryFixService,
    private readonly knowledge: KnowledgeService,
    private readonly kfAgentService: KfAgentService,
    private readonly salesLlmService: SalesLlmService,
    private readonly replyActions: KfReplyActionsService,
    private readonly kfApiService: WechatKfApiService,
    private readonly compliance: KfComplianceService,
    private readonly agentResolver: AgentResolverService,
    private readonly contactMemory: ContactMemoryService,
    private readonly redisService: RedisService,
    @Inject(KF_TOOL_REGISTRY) private readonly registry: ToolRegistryService,
  ) {}

  /**
   * 加载场景管线并执行。
   * @returns true = 管线已接管本轮；false = 无可用管线（调用方落回硬编码路径）
   */
  async tryRun(
    sceneKey: string,
    base: Pick<
      KfPipelineRunContext,
      'openKfId' | 'externalUserId' | 'session' | 'recentMessages' | 'trace'
    >,
  ): Promise<boolean> {
    const row = await this.prisma.agentPipeline
      .findUnique({ where: { sceneKey } })
      .catch(() => null);
    if (!row?.enabled) return false;

    const parsed = KfPipelineDocSchema.safeParse(row.steps ?? {});
    if (!parsed.success) {
      this.logger.warn(
        `管线配置非法，落回硬编码路径: sceneKey=${sceneKey}, version=${row.version}, ${parsed.error.message.slice(0, 300)}`,
      );
      return false;
    }

    await this.run(parsed.data, base);
    return true;
  }

  async run(
    doc: KfPipelineDoc,
    base: Pick<
      KfPipelineRunContext,
      'openKfId' | 'externalUserId' | 'session' | 'recentMessages' | 'trace'
    >,
  ): Promise<void> {
    const ctx: KfPipelineRunContext = {
      ...base,
      route: { intent: 'CONSULT', confidence: 0 },
      knowledgeHits: [],
      shortCircuit: false,
      stepOutputs: {},
    };
    await this.runSteps(doc.steps, ctx);
  }

  /** 顺序执行步骤；短路（分支收敛）即整轮终止 */
  private async runSteps(steps: KfPipelineStep[], ctx: KfPipelineRunContext): Promise<void> {
    for (const step of steps) {
      if (ctx.shortCircuit) return;
      if (step.type === 'branch') {
        // 首个命中 intent 的 case 生效；path 走完未短路则落回 branch 之后的步骤（fall-through 语义）
        const hit = step.cases.find((c) => c.when.includes(ctx.route.intent));
        if (hit) await this.runSteps(hit.steps, ctx);
        continue;
      }
      await this.runStep(step, ctx);
    }
  }

  private async runStep(step: KfPathStep, ctx: KfPipelineRunContext): Promise<void> {
    switch (step.type) {
      case 'intent': {
        // 与硬编码语义一致：KF_INTENT_ROUTING_ENABLED=false 时跳过分类，route 保持 CONSULT 降级
        if (this.settings.get('KF_INTENT_ROUTING_ENABLED') !== 'false') {
          ctx.route = await this.kfIntentService.classify(ctx.recentMessages, ctx.trace);
          this.logger.log(
            `意图路由: intent=${ctx.route.intent}, confidence=${ctx.route.confidence}, to=${ctx.externalUserId}`,
          );
        }
        return;
      }
      case 'queryFix': {
        if (!step.enabled) return;
        const current = this.lastUserMessage(ctx);
        if (!current) return;
        ctx.fixedQuery = await this.kfQueryFixService.fixQuery(ctx.recentMessages, current, {
          historyWindow: step.historyWindow,
          timeoutMs: step.timeoutMs,
          trace: ctx.trace,
        });
        return;
      }
      case 'knowledgeRetrieve': {
        const query = ctx.fixedQuery ?? this.lastUserMessage(ctx) ?? '';
        ctx.knowledgeHits = await this.knowledge.retrieve(query, step.topK).catch(() => []);
        return;
      }

      case 'keywordScan': {
        const current = this.lastUserMessage(ctx) ?? '';
        const hit = step.keywords.find((kw) => current.includes(kw));
        if (!hit) return;
        this.logger.log(`关键词命中转人工: keyword=${hit}, to=${ctx.externalUserId}`);
        await this.replyActions.escalateAndReply(ctx.openKfId, ctx.externalUserId, ctx.session, {
          reply: this.resolveText(step.reply),
          reason: `关键词触发: ${hit}`,
          routeIntent: ctx.route.intent,
          confidence: ctx.route.confidence,
          recentMessages: ctx.recentMessages,
          intentLevel: ctx.session.intentLevel,
        });
        ctx.shortCircuit = true;
        return;
      }

      case 'toolCall': {
        const resolved = await this.agentResolver.resolve('kf_reception');
        // 身份硬绑定语义不变：入参零身份，服务端从会话链路注入（LLM/配置都伪造不了顾客身份）
        const contact = await this.prisma.contact
          .findUnique({ where: { id: ctx.session.contactId }, select: { userId: true } })
          .catch(() => null);
        const kfCtx = {
          adminId: `kf:${ctx.externalUserId}`,
          externalUserId: ctx.externalUserId,
          contactId: ctx.session.contactId,
          userId: contact?.userId ?? null,
          openKfId: ctx.openKfId,
          sessionId: ctx.session.id,
        };
        const allow = resolved.toolAllowlist ?? undefined;
        const result = await this.registry.execute(step.tool, step.args, kfCtx, allow);
        if (!result.ok) {
          this.logger.warn(
            `toolCall 失败: tool=${step.tool}, onFailure=${step.onFailure}, error=${result.content.slice(0, 120)}`,
          );
          if (step.onFailure === 'abort') ctx.shortCircuit = true;
          return;
        }
        ctx.stepOutputs[step.outputKey] = result.result;
        this.logger.log(`toolCall 完成: tool=${step.tool}, outputKey=${step.outputKey}`);
        return;
      }
      case 'generate': {
        await this.runGenerate(step.mode, ctx);
        return;
      }
      case 'offTopicReply': {
        await this.replyActions.replyOffTopic(ctx.openKfId, ctx.externalUserId, ctx.session, {
          ...ctx.route,
          intent: 'OFF_TOPIC',
        });
        ctx.shortCircuit = true;
        return;
      }
      case 'productCardReply': {
        // 未命中商品/已发过卡/客户消息无该商品词汇证据 → skipped → 落回主链
        // （与硬编码 SALES 分支落回语义一致；证据闸门单源 product-card-evidence）
        if (
          !ctx.route.product ||
          (await this.replyActions.hasSentProductCard(ctx.session)) ||
          !hasProductCardEvidence(ctx.route.product, ctx.recentMessages)
        ) {
          return;
        }
        await this.replyActions.replyWithProductCard(
          ctx.openKfId,
          ctx.externalUserId,
          ctx.session,
          ctx.route,
          ctx.recentMessages,
        );
        ctx.shortCircuit = true;
        return;
      }
      case 'escalate': {
        await this.replyActions.escalateAndReply(ctx.openKfId, ctx.externalUserId, ctx.session, {
          reply: this.resolveText(step.reply),
          reason:
            step.reasonSource === 'llm'
              ? (ctx.response?.escalationReason ?? `意图识别: ${ctx.route.intent}`)
              : `意图识别: ${ctx.route.intent}`,
          routeIntent: ctx.route.intent,
          confidence: ctx.route.confidence,
          recentMessages: ctx.recentMessages,
          intentLevel: ctx.session.intentLevel,
        });
        ctx.shortCircuit = true;
        return;
      }
      case 'deliverReply': {
        await this.runDeliverReply(ctx);
        return;
      }
      case 'persistTurn': {
        await this.runPersistTurn(ctx);
        return;
      }
    }
  }

  /** LLM 生成：三级降级链（工具循环→单次→固定兜底）+ 状态机白名单校验（协议保留区） */
  private async runGenerate(
    mode: 'toolLoopFirst' | 'singleOnly',
    ctx: KfPipelineRunContext,
  ): Promise<void> {
    const session = ctx.session;
    const knowledgeRefs = this.knowledge.formatForPrompt(ctx.knowledgeHits) || undefined;
    const memoryLines = this.contactMemory.formatForPrompt(
      (session.contact?.memories ?? []) as never[],
    );
    // C2-1 接续：消费「回收提示语未送达」标记（读后即删；TTL 1h 兜底），与硬编码路径同语义
    // （ctx.session 为窄化 select 无 sessionKey，按其组合格式 `${openKfId}:${externalUserId}` 拼）
    const reclaimNoticeKey = `kf:reclaim:notice:${ctx.openKfId}:${ctx.externalUserId}`;
    const reclaimNotice = await this.redisService.get<string>(reclaimNoticeKey).catch(() => null);
    if (reclaimNotice) {
      await this.redisService.del(reclaimNoticeKey).catch(() => undefined);
    }
    const llmCtx = {
      sessionState: session.state,
      intentLevel: session.intentLevel,
      turnCount: session.turnCount,
      messages: ctx.recentMessages,
      knowledgeRefs,
      profileSummary: session.contact?.profileSummary ?? undefined,
      memorySection: memoryLines || undefined,
      extraContext: reclaimNotice
        ? `## 接续说明（系统提示）\n顾客刚经历人工接待超时未响应、已自动收回由你接待：回复开头先自然致歉并告知「专属顾问暂时不在线，我先继续为您服务」，再回应顾客本次消息（参考话术：${reclaimNotice}）`
        : undefined,
      trace: ctx.trace,
    };

    let response: SalesLlmResponse & { toolTrace?: string[] };
    if (mode === 'toolLoopFirst' && this.settings.get('KF_TOOLS_ENABLED') !== 'false') {
      try {
        const contact = await this.prisma.contact
          .findUnique({ where: { id: session.contactId }, select: { userId: true } })
          .catch(() => null);
        response = await this.kfAgentService.generateReplyWithTools(llmCtx, {
          externalUserId: ctx.externalUserId,
          contactId: session.contactId,
          userId: contact?.userId ?? null,
          openKfId: ctx.openKfId,
          sessionId: session.id,
        });
      } catch (err: any) {
        this.logger.warn(`工具循环失败，回退单次生成: ${err.message}`);
        response = await this.generateSingleReply({
          ...llmCtx,
          trace: { ...ctx.trace, degradedFrom: 'kf_tools_loop' },
        });
      }
    } else {
      response = await this.generateSingleReply(llmCtx);
    }

    ctx.response = response;
    ctx.validatedState = this.salesLlmService.validateTransition(session.state, response.newState);
  }

  /** 出站五连（协议保留区，顺序不可配置）：escalate 短路 → 文本 → 参考链接 → 轮次名片 → 订单卡 */
  private async runDeliverReply(ctx: KfPipelineRunContext): Promise<void> {
    const response = ctx.response;
    if (!response) {
      this.logger.warn('deliverReply 前无 generate 产物，跳过出站（契约校验应已拦截此配置）');
      return;
    }

    if (response.escalateToHuman) {
      await this.replyActions.escalateAndReply(ctx.openKfId, ctx.externalUserId, ctx.session, {
        reply: response.reply,
        reason: response.escalationReason ?? 'LLM 判断转人工',
        routeIntent: 'CONSULT',
        confidence: response.confidence,
        aiIntentLevel: response.intentLevel,
        recentMessages: ctx.recentMessages,
        intentLevel: ctx.session.intentLevel,
      });
      // 转人工后直接收敛：escalate 与 sendPaymentLink prompt 语义互斥，LLM 同真属噪声，不再逼单
      ctx.shortCircuit = true;
      return;
    }

    // 合规红线（机制硬编码）：命中禁用词 → 不发送该回复，改发兜底话术并转人工
    //（与 escalateToHuman 同收敛：链接卡/订单卡全跳过）
    const compliance = this.compliance.check(response.reply);
    if (compliance.ok === false) {
      this.logger.warn(
        `合规拦截: words=[${compliance.words.join(',')}], to=${ctx.externalUserId}, reply=${response.reply.slice(0, 60)}`,
      );
      await this.replyActions.escalateAndReply(ctx.openKfId, ctx.externalUserId, ctx.session, {
        reply: this.compliance.fallbackReply(),
        reason: `合规拦截: ${compliance.words.join(',')}`,
        routeIntent: 'CONSULT',
        confidence: response.confidence,
        aiIntentLevel: response.intentLevel,
        recentMessages: ctx.recentMessages,
        intentLevel: ctx.session.intentLevel,
      });
      ctx.shortCircuit = true;
      return;
    }

    // 知识参考合入主回复单条下发（写回 response.reply，persistTurn 落库与实发一致）
    response.reply = this.replyActions.appendKnowledgeReferences(
      response.reply,
      ctx.knowledgeHits,
      response.references,
    );
    await this.kfApiService.sendText(ctx.openKfId, ctx.externalUserId, response.reply);
    this.logger.log(
      `AI 回复已发送: to=${ctx.externalUserId}, state=${ctx.validatedState}, confidence=${response.confidence}`,
    );

    if (ctx.session.turnCount >= Number(this.settings.get('KF_ESCALATE_TURN_THRESHOLD') ?? '20')) {
      await this.replyActions.maybeSendContactCard(ctx.openKfId, ctx.externalUserId, ctx.session);
    }

    // S3 发卡上移：工具调用过 create_package_order → 按其结果查单发卡；toolTrace 兜底守卫防双卡
    const toolCalls =
      (response as { toolCalls?: { name: string; result: Record<string, unknown> }[] }).toolCalls ??
      [];
    const packageCall = toolCalls.find((c) => c.name === KF_PACKAGE_ORDER_TOOL);
    const toolTrace = (response as { toolTrace?: string[] }).toolTrace;
    if (packageCall) {
      await this.replyActions.sendCardForToolCall(
        ctx.openKfId,
        ctx.externalUserId,
        ctx.session.id,
        packageCall,
      );
    } else if (response.sendPaymentLink && !toolTrace?.includes('create_package_order')) {
      await this.replyActions.sendOrderCard(
        ctx.openKfId,
        ctx.externalUserId,
        ctx.session.id,
        response.recommendedProductId
          ? [{ slug: response.recommendedProductId, quantity: 1 }]
          : undefined,
      );
    }
  }

  /** 落库 + 会话状态 + CONVERTED 联动（协议保留区，全审计字段） */
  private async runPersistTurn(ctx: KfPipelineRunContext): Promise<void> {
    const response = ctx.response;
    if (!response || ctx.validatedState === undefined) {
      this.logger.warn('persistTurn 前无 generate 产物，跳过落库（契约校验应已拦截此配置）');
      return;
    }
    const toolTrace = (response as { toolTrace?: string[] }).toolTrace;
    await this.prisma.conversationMessage.create({
      data: {
        sessionId: ctx.session.id,
        role: 'assistant',
        type: response.sendPaymentLink ? 'LINK_CARD' : 'TEXT',
        origin: 'SERVICER',
        content: response.reply,
        openKfId: ctx.openKfId,
        externalUserId: ctx.externalUserId,
        sendTime: new Date(),
        internalNote: toolTrace?.length ? `tools=${toolTrace.join(',')}` : null,
        routeIntent: ctx.route.intent,
        aiIntentLevel: response.intentLevel as any,
        aiConfidence: response.confidence,
        sendPaymentCard: response.sendPaymentLink,
        recommendedProductId: response.recommendedProductId || null,
        escalationReason: response.escalationReason || null,
      },
    });

    await this.prisma.conversationSession.update({
      where: { id: ctx.session.id },
      data: {
        state: ctx.validatedState as any,
        intentLevel: response.intentLevel as any,
        lastActiveAt: new Date(),
      },
    });

    if (ctx.validatedState === 'CONVERTED') {
      await this.prisma.contact.update({
        where: { id: ctx.session.contactId },
        data: { status: 'CONVERTED', convertedAt: new Date() },
      });
    }
  }

  /** 单次生成（无工具循环）：失败降级固定兜底话术 */
  private async generateSingleReply(llmCtx: {
    sessionState: string;
    intentLevel: string;
    turnCount: number;
    messages: { role: 'user' | 'assistant'; content: string }[];
    knowledgeRefs?: string;
    profileSummary?: string;
    trace?: LlmTraceMeta;
  }): Promise<SalesLlmResponse> {
    try {
      return await this.salesLlmService.generateReply(llmCtx);
    } catch (err: any) {
      this.logger.error(`LLM 调用失败，使用降级回复: ${err.message}`);
      return this.salesLlmService.getFallbackResponse();
    }
  }

  private resolveText(src: PipelineTextSource): string {
    if (src.kind === 'literal') return src.text;
    return this.settings.get(src.key) ?? src.fallback;
  }

  private lastUserMessage(ctx: KfPipelineRunContext): string | undefined {
    return [...ctx.recentMessages].reverse().find((m) => m.role === 'user')?.content;
  }
}
