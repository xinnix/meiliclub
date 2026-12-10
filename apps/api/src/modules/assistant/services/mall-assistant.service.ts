import {
  BadRequestException,
  ForbiddenException,
  HttpStatus,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { ConversationEngine } from '../../conversation/services/conversation-engine.service';
import { KnowledgeService } from '../../knowledge/services/knowledge.service';
import { KfComplianceService } from '../../conversation/services/kf-compliance.service';
import type {
  AssistantTurn,
  ConversationTurnInput,
  SelfServiceIdentity,
} from '../../conversation/types';
import { ProductContextProvider, MallContextRef } from './context-provider';
import { MallLlmKernel } from './mall-llm-kernel';
import { UserServiceProfileService } from '../../service-desk/services/user-service-profile.service';
import { MallAgentService } from './mall-agent.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';

// ─── 入参契约（REST 手动校验；小程序端不入 tRPC 强类型体系） ─────────────

export const AssistantChatSchema = z.object({
  sessionId: z.string().min(1).max(64),
  message: z.string().trim().min(1).max(2000),
  contextSlug: z.string().max(200).optional(),
});
export const AssistantSessionSchema = z.object({ contextSlug: z.string().max(200).optional() });

const ANON_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

/** 默认欢迎语与快捷问（v1 静态；后续可从 AgentProfile.personaPrompt 派生） */
const DEFAULT_WELCOME = '你好，我是小芬～可以帮你介绍商品、查订单、查积分，有什么想了解的？';
const DEFAULT_QUICK_QUESTIONS = ['有什么推荐？', '怎么查我的订单？', '积分怎么用？'];

/** 会话历史窗口（与 KF 同参数） */

export interface AssistantChatResponse {
  sessionId: string;
  reply: string;
  references: AssistantReference[];
  degraded: boolean;
  suggestedActions: SuggestedAction[];
  context: ReturnType<ProductContextProvider['display']> | null;
  quickQuestions: string[];
}

/** 知识库参考标注：标题取条目 title（服务端权威），url 过白名单（本轮命中条目） */
export interface AssistantReference {
  title: string;
  url: string;
}

export type SuggestedAction =
  | { type: 'go_product'; slug: string; label: string }
  | { type: 'go_order_confirm'; items: { slug: string; quantity: number }[]; label: string }
  | { type: 'open_customer_service'; label: string };

/**
 * mall 通道适配器（ChannelAdapter）：会话生命周期 + 引擎调用 + 动作执行 + 落库。
 * 与 KF 的 WechatKfService.executeAutoReply 残余段同层——引擎判定之上的通道 I/O 全部收敛于此。
 * 红线（PRD N3②）：仅响应本端用户主动提问；sendPaymentLink 强制 false（骨架禁 + 此处双保险）；
 * 不自动建单（suggestedActions 仅引导跳转下单页）。
 */
@Injectable()
export class MallAssistantService {
  private readonly logger = new Logger(MallAssistantService.name);
  private readonly engine: ConversationEngine;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly contextProvider: ProductContextProvider,
    private readonly knowledge: KnowledgeService,
    compliance: KfComplianceService,
    kernel: MallLlmKernel,
    agent: MallAgentService,
    private readonly userServiceProfile: UserServiceProfileService,
    private readonly llm: LlmClientService,
  ) {
    // mall 通道引擎装配（KF 侧同构：createKfConversationEngine 工厂在 wechat-kf）
    this.engine = new ConversationEngine({
      agent,
      kernel: {
        singleGenerate: (ctx) => kernel.generateReply(ctx),
        validateTransition: (current, suggested) => kernel.validateTransition(current, suggested),
        fallbackResponse: () => kernel.fallbackResponse(),
      },
      knowledge,
      compliance,
    });
  }

  // ─── 语音输入（按住说话 → 后端 ASR 转写） ────────────────────

  /** 转写音频限制：与 qwen3-asr 服务端上限一致（10MB）；格式白名单对应 input_audio 支持集 */
  static readonly VOICE_MAX_BYTES = 10 * 1024 * 1024;
  static readonly VOICE_FORMATS = new Set(['mp3', 'aac', 'wav', 'm4a']);

  /**
   * 语音转文字：multipart 音频 → OpenAI 兼容 ASR（input_audio）→ 文本。
   * 只做输入手段，不落库不进会话；未配置 ASR 接入时 400 可读提示（文字输入不受影响）。
   */
  async transcribeVoice(file: {
    buffer: Buffer;
    size?: number;
    originalname?: string;
  }): Promise<{ text: string }> {
    this.assertEnabled();
    if (!file?.buffer?.length) throw new BadRequestException('缺少音频文件');
    if (file.size > MallAssistantService.VOICE_MAX_BYTES) {
      throw new BadRequestException('录音过长（上限 10MB）');
    }
    const ext = (file.originalname?.split('.').pop() ?? '').toLowerCase();
    if (!MallAssistantService.VOICE_FORMATS.has(ext)) {
      throw new BadRequestException('不支持的录音格式');
    }

    const cfg = await this.resolveAsrConfig();
    if (!cfg) {
      throw new BadRequestException('语音识别未配置，请联系商家管理员');
    }
    try {
      const text = await this.llm.transcribeAudio({
        audioBase64: file.buffer.toString('base64'),
        format: ext,
        apiUrl: cfg.apiUrl,
        apiKey: cfg.apiKey,
        model: cfg.model,
        timeoutMs: 15_000,
        trace: {
          sceneKey: 'mall_assistant',
          refType: 'assistant_voice',
          llmConfigId: cfg.llmConfigId,
        },
      });
      return { text };
    } catch (e) {
      this.logger.warn(`语音转写失败: ${(e as Error).message}`);
      // 502 = 上游 ASR 失败（与 400 参数错区分）；HttpException 保住可读文案（裸 Error 会被过滤器吞成 Internal server error）
      throw new HttpException('语音识别失败，请重试或改用文字输入', HttpStatus.BAD_GATEWAY);
    }
  }

  /**
   * 语音识别配置解析链（对齐 EmbeddingService.resolveConfig）：
   * 平台参数「语音识别接入」（ASR_LLM_CONFIG_ID → LlmConfig 行）优先；
   * 无效/未选回退历史键 ASR_API_URL/KEY（deprecated，配置入口已从平台参数移除）；
   * 全空 = null（语音输入不可用）。模型：ASR_MODEL 显式 > 接入默认模型 > qwen3-asr-flash。
   * 绑定行每次解析直查，配置改完即生效（Embedding 同款，无缓存生命周期问题）。
   */
  private async resolveAsrConfig(): Promise<{
    apiUrl: string;
    apiKey: string;
    model: string;
    llmConfigId?: string;
  } | null> {
    const boundId = this.settings.get('ASR_LLM_CONFIG_ID')?.trim();
    if (boundId) {
      const cfg = await this.prisma.llmConfig
        .findUnique({ where: { id: boundId } })
        .catch(() => null);
      if (cfg?.enabled && cfg.apiUrl && cfg.apiKey) {
        return {
          apiUrl: cfg.apiUrl.replace(/\/+$/, ''),
          apiKey: cfg.apiKey,
          model: this.settings.get('ASR_MODEL')?.trim() || cfg.model || 'qwen3-asr-flash',
          llmConfigId: cfg.id,
        };
      }
      this.logger.warn(
        `平台参数「语音识别接入」指向的 LLM 接入无效（停用或缺少地址/密钥），回退历史 ASR_* 配置: ${boundId}`,
      );
    }
    const apiUrl = this.settings.get('ASR_API_URL')?.trim();
    const apiKey = this.settings.get('ASR_API_KEY')?.trim();
    if (!apiUrl || !apiKey) return null;
    return {
      apiUrl,
      apiKey,
      model: this.settings.get('ASR_MODEL')?.trim() || 'qwen3-asr-flash',
    };
  }

  // ─── 配置与会话 ────────────────────────────────────────────

  /** 硬门控：404 而非 503（防重试风暴且不暴露端点存在性） */
  assertEnabled(): void {
    if (this.settings.get('MALL_ASSISTANT_ENABLED') === 'false') {
      throw new NotFoundException('助手未开放');
    }
  }

  async getConfig(contextSlug?: string) {
    this.assertEnabled();
    let quickQuestions = DEFAULT_QUICK_QUESTIONS;
    if (contextSlug) {
      const resolved = await this.contextProvider.resolve(contextSlug);
      if (resolved) quickQuestions = this.contextProvider.quickQuestions(resolved.ref);
    }
    return { enabled: true, welcome: DEFAULT_WELCOME, quickQuestions };
  }

  /** 会话 get-or-create（登录 `ma:u:<userId>` / 匿名 `ma:anon:<anonId>`）+ 历史回放 */
  async ensureSession(input: { userId?: string | null; anonId?: string; contextSlug?: string }) {
    this.assertEnabled();
    const sessionKey = this.buildSessionKey(input.userId ?? null, input.anonId);
    let session = await this.prisma.conversationSession.findUnique({ where: { sessionKey } });

    // TTL：过期顺路重置为新一轮（与 KF batchPersist 同语义，参数独立）
    const ttlMs = Number(this.settings.get('ASSISTANT_SESSION_TTL_MINUTES') ?? '720') * 60_000;
    const expired = !!session && Date.now() - session.lastActiveAt.getTime() > ttlMs;
    if (expired) {
      session = await this.prisma.conversationSession.update({
        where: { id: session.id },
        data: { state: 'GREETING', intentLevel: 'UNKNOWN', turnCount: 0, resetAt: new Date() },
      });
    }

    // 页面上下文：每轮入参而非会话固定；切换时顺路重置（从商品 A 跳商品 B，新话题新轮次）
    let contextRef: MallContextRef | null = this.readContextRef(session?.contextRef);
    let contextProduct = contextRef
      ? ((await this.contextProvider.resolve(contextRef.slug))?.product ?? null)
      : null;
    if (input.contextSlug && input.contextSlug !== contextRef?.slug) {
      const resolved = await this.contextProvider.resolve(input.contextSlug);
      if (!resolved) throw new BadRequestException(`商品不存在或已下架: ${input.contextSlug}`);
      contextRef = resolved.ref;
      contextProduct = resolved.product;
      session = session
        ? await this.prisma.conversationSession.update({
            where: { id: session.id },
            data: {
              contextRef: contextRef as unknown as object,
              state: 'GREETING',
              intentLevel: 'UNKNOWN',
              turnCount: 0,
              resetAt: new Date(),
            },
          })
        : null;
    }

    if (!session) {
      session = await this.prisma.conversationSession.create({
        data: {
          channel: 'MINIAPP',
          sessionKey,
          userId: input.userId ?? null,
          anonId: input.userId ? null : (input.anonId ?? null),
          contactId: null,
          openKfId: null,
          contextRef: contextRef ? (contextRef as unknown as object) : undefined,
        },
      });
    }

    const history = await this.loadHistory(session.id);
    // 语音入口可用性：前端据此切换 placeholder/提示图标（未配置时文案不误导）
    const asrAvailable = (await this.resolveAsrConfig()) !== null;
    return {
      sessionId: session.id,
      context: contextRef ? this.contextProvider.display(contextRef) : null,
      quickQuestions:
        contextRef && contextProduct
          ? this.contextProvider.quickQuestions(contextRef)
          : DEFAULT_QUICK_QUESTIONS,
      history,
      asrAvailable,
    };
  }

  /** 一轮对话：归属校验 → 上下文切换 → 引擎 → suggestedActions → 落库 */
  async chat(input: {
    sessionId: string;
    message: string;
    contextSlug?: string;
    userId?: string | null;
    anonId?: string;
  }): Promise<AssistantChatResponse> {
    this.assertEnabled();
    const session = await this.prisma.conversationSession.findUnique({
      where: { id: input.sessionId },
    });
    if (!session || session.channel !== 'MINIAPP') {
      throw new BadRequestException('会话不存在');
    }
    // 归属：登录态校验归属；匿名会话以 sessionId 为 bearer capability（cuid 不可枚举，v1 接受）
    if (session.userId && input.userId !== session.userId) {
      throw new ForbiddenException('会话不属于当前用户');
    }

    // 页面上下文（每轮入参；切换顺路重置 + 更新）
    let contextRef = this.readContextRef(session.contextRef);
    let contextProduct: Awaited<ReturnType<ProductContextProvider['resolve']>>['product'] | null =
      contextRef ? ((await this.contextProvider.resolve(contextRef.slug))?.product ?? null) : null;
    if (input.contextSlug && input.contextSlug !== contextRef?.slug) {
      const resolved = await this.contextProvider.resolve(input.contextSlug);
      if (!resolved) throw new BadRequestException(`商品不存在或已下架: ${input.contextSlug}`);
      contextRef = resolved.ref;
      contextProduct = resolved.product;
      await this.prisma.conversationSession.update({
        where: { id: session.id },
        data: {
          contextRef: contextRef as unknown as object,
          state: 'GREETING',
          intentLevel: 'UNKNOWN',
          turnCount: 0,
          resetAt: new Date(),
        },
      });
    }

    // 先落用户消息（含上下文审计），再加载历史（含本轮）
    await this.prisma.conversationMessage.create({
      data: {
        sessionId: session.id,
        role: 'user',
        type: 'TEXT',
        origin: 'CUSTOMER',
        content: input.message,
        contextRef: contextRef ? (contextRef as unknown as object) : undefined,
        sendTime: new Date(),
      },
    });
    const history = await this.loadHistory(session.id);

    const identity: SelfServiceIdentity = {
      channel: 'MINIAPP',
      sessionId: session.id,
      userId: input.userId ?? null,
      contactId: null,
      anonId: input.userId ? undefined : (input.anonId ?? undefined),
    };
    // 未登录 tools:false（匿名不跑工具循环省无效轮次；登录态白名单由 AgentProfile.tools 控制）
    const toolsEnabled = Boolean(input.userId);

    const turnInput: ConversationTurnInput = {
      sceneKey: 'mall_assistant',
      state: session.state as string,
      intentLevel: session.intentLevel as string,
      turnCount: session.turnCount,
      messages: history,
      profileSummary: undefined, // B 端长文本画像段不进 C 端语态；记忆走 memorySection（自声明 + 企微侧降级链）
      memorySection: input.userId
        ? await this.userServiceProfile.buildMemorySection(input.userId)
        : undefined,
      retrievalQueryOverride: contextRef
        ? `${input.message} ${this.contextProvider.retrievalHint(contextRef)}`
        : undefined,
      extraContext: contextProduct
        ? this.contextProvider.buildPromptSection(contextProduct)
        : undefined,
      toolsEnabled,
      identity,
      clamp: {
        maxTurns: 2,
        totalBudgetMs: 20_000,
        turnTimeoutMs: 12_000,
      },
      // 用量埋点：一次会话请求 = 一个 traceId（工具循环/降级链共享）
      trace: { traceId: randomUUID(), refType: 'session', refId: session.id },
    };

    const turn = await this.engine.execute(turnInput);
    await this.persistTurn(session.id, identity, input.message, contextRef, turn);

    return {
      sessionId: session.id,
      reply: turn.reply,
      references: this.pickReferences(turn),
      degraded: turn.degradedFromTools,
      suggestedActions: this.buildSuggestedActions(turn),
      context: contextRef ? this.contextProvider.display(contextRef) : null,
      quickQuestions:
        contextRef && contextProduct
          ? this.contextProvider.quickQuestions(contextRef)
          : DEFAULT_QUICK_QUESTIONS,
    };
  }

  /**
   * 参考标注：LLM 回抄的 URL 只认本轮命中条目的 sourceUrl（精确匹配，防编造——
   * 实测模型会把订单号等误填进 references），标题取条目 title（服务端权威）。
   * 白名单语义与 KF sendKnowledgeReferences 一致，因 KF 版耦合 sendLink 副作用而不抽公共。
   */
  private pickReferences(turn: AssistantTurn): AssistantReference[] {
    const whitelist = new Map(
      turn.knowledgeHits.filter((h) => h.sourceUrl).map((h) => [h.sourceUrl as string, h]),
    );
    const picked = [...new Set(turn.references)].filter((u) => whitelist.has(u)).slice(0, 2);
    return picked.map((u) => ({ title: whitelist.get(u)!.title, url: u }));
  }

  /** 重置：状态/轮次归零 + resetAt（历史保留供回放，与 KF session-reset 同语义） */
  async reset(input: { sessionId: string; userId?: string | null }) {
    this.assertEnabled();
    const session = await this.prisma.conversationSession.findUnique({
      where: { id: input.sessionId },
    });
    if (!session || session.channel !== 'MINIAPP') throw new BadRequestException('会话不存在');
    if (session.userId && input.userId !== session.userId) {
      throw new ForbiddenException('会话不属于当前用户');
    }
    await this.prisma.conversationSession.update({
      where: { id: session.id },
      data: { state: 'GREETING', intentLevel: 'UNKNOWN', turnCount: 0, resetAt: new Date() },
    });
    return { ok: true };
  }

  // ─── 内部 ──────────────────────────────────────────────────

  private buildSessionKey(userId: string | null, anonId?: string): string {
    if (userId) return `ma:u:${userId}`;
    if (anonId && ANON_ID_RE.test(anonId)) return `ma:anon:${anonId}`;
    throw new BadRequestException('缺少身份：请登录或携带 x-anon-id 头（8-64 位字母数字）');
  }

  private readContextRef(raw: unknown): MallContextRef | null {
    if (!raw || typeof raw !== 'object') return null;
    const ref = raw as { type?: string; slug?: string };
    if (ref.type !== 'product' || !ref.slug) return null;
    return raw as MallContextRef;
  }

  private async loadHistory(sessionId: string) {
    const maxHistory = Number(this.settings.get('LLM_MAX_HISTORY_MESSAGES') ?? '20');
    const rows = await this.prisma.conversationMessage.findMany({
      where: { sessionId, role: { in: ['user', 'assistant'] }, type: 'TEXT' },
      orderBy: { sendTime: 'desc' },
      take: maxHistory,
      select: { role: true, content: true },
    });
    return rows.reverse() as { role: 'user' | 'assistant'; content: string }[];
  }

  /** 落库 + 会话回写（⑭⑮ 的 mall 子集；无 CONVERTED→Contact 联动） */
  private async persistTurn(
    sessionId: string,
    identity: SelfServiceIdentity,
    userMessage: string,
    contextRef: MallContextRef | null,
    turn: AssistantTurn,
  ): Promise<void> {
    // sendPaymentLink 双保险（骨架禁 + 此处强制）：mall 永不出 LINK_CARD
    const sendPaymentLink = false;
    await this.prisma.conversationMessage.create({
      data: {
        sessionId,
        role: 'assistant',
        type: 'TEXT',
        origin: 'SERVICER',
        content: turn.reply,
        sendTime: new Date(),
        internalNote: turn.toolTrace.length ? `tools=${turn.toolTrace.join(',')}` : null,
        aiIntentLevel: turn.intentLevel as any,
        aiConfidence: turn.confidence,
        sendPaymentCard: sendPaymentLink,
        recommendedProductId: turn.recommendedProductId || null,
        escalationReason: turn.escalationReason || null,
        contextRef: contextRef ? (contextRef as unknown as object) : undefined,
      },
    });
    await this.prisma.conversationSession.update({
      where: { id: sessionId },
      data: {
        state: turn.newState as any,
        intentLevel: turn.intentLevel as any,
        turnCount: { increment: 1 },
        lastActiveAt: new Date(),
      },
    });
    void userMessage;
    void identity;
  }

  /** AssistantTurn → 前端动作按钮（购买引导由页面承接，不自动建单） */
  private buildSuggestedActions(turn: AssistantTurn): SuggestedAction[] {
    const actions: SuggestedAction[] = [];
    if (turn.escalateToHuman || turn.complianceBlocked) {
      actions.push({ type: 'open_customer_service', label: '联系人工客服' });
      return actions; // 转人工收敛：不再叠加购买引导
    }
    if (turn.recommendedProductId) {
      const high = ['HIGH', 'CLOSING'].includes(turn.intentLevel);
      if (high) {
        actions.push({
          type: 'go_order_confirm',
          items: [{ slug: turn.recommendedProductId, quantity: 1 }],
          label: '去下单',
        });
      } else {
        actions.push({
          type: 'go_product',
          slug: turn.recommendedProductId,
          label: '查看商品',
        });
      }
    }
    return actions;
  }
}
