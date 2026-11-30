import type { SessionState, SalesLlmResponse } from '@meiliclub/shared';
import type { KnowledgeService } from '../knowledge/services/knowledge.service';
import type { StyleExampleService } from '../style-training/services/style-example.service';
import type { KfIntentResult } from './services/kf-intent.types';
import type { LlmTraceMeta } from '../../shared/services/llm-client.service';

/** 自助会话身份（服务端从会话链路解析，硬绑定注入——LLM 不可传身份参数） */
export interface SelfServiceIdentity {
  channel: 'WECHAT_KF' | 'MINIAPP';
  sessionId: string;
  userId: string | null;
  contactId: string | null;
  /** 仅 KF 通道 */
  externalUserId?: string;
  openKfId?: string;
  /** 仅 MINIAPP 未登录 */
  anonId?: string;
}

/** 工具执行上下文（通道自助域）：基类 ToolExecContext 不加字段，boss 工具保持纯净 */
export interface SelfServiceToolContext {
  /** 缺省可由 openKfId 有无判别（KF 既有构造点未带此字段，保持兼容） */
  channel?: 'WECHAT_KF' | 'MINIAPP';
  sessionId: string;
  userId: string | null;
  contactId: string | null;
  externalUserId?: string;
  openKfId?: string;
  anonId?: string;
  /** 审计归属槽位（复用 ToolExecContext.adminId）：'kf:<externalUserId>' / 'miniapp:<userId|anon:x>' */
  adminId: string;
}

/** 工具循环预算（通道适配器按场景传入；实现侧仍可用更紧的硬上限 clamp） */
export interface TurnClamp {
  maxTurns: number;
  totalBudgetMs: number;
  turnTimeoutMs: number;
}

/** LLM 生成上下文（与 SalesLlmContext 同构，避免 conversation → wechat-kf 反向依赖） */
export interface GenerationContext {
  sessionState: string;
  intentLevel: string;
  turnCount: number;
  messages: { role: 'user' | 'assistant'; content: string }[];
  /** 知识库检索结果段；空/缺省则不注入 */
  knowledgeRefs?: string;
  /** 示例话术段（语气学习 few-shot，style-training 产出）；空/缺省则不注入 */
  styleRefs?: string;
  /** 客户画像段落（长期记忆）；空/缺省则不注入 */
  profileSummary?: string;
  /** 客户记忆卡段（结构化长期记忆，预渲染字符串）；空/缺省则不注入 */
  memorySection?: string;
  /** 通道附加 prompt 段落（mall 商品上下文等）；空/缺省则不注入 */
  extraContext?: string;
  /** 用量埋点元数据（traceId/refType/refId；degradedFrom 由降级链注入） */
  trace?: LlmTraceMeta;
}

/** 受限工具循环的通道无关接口（KF=KfAgentService 包装；mall=assistant 模块实现） */
export interface ConversationAgent {
  generate(
    ctx: GenerationContext,
    identity: SelfServiceIdentity,
    clamp?: TurnClamp,
  ): Promise<SalesLlmResponse & { toolTrace?: string[]; toolCalls?: ConversationToolCall[] }>;
}

/** 单轮工具调用记录（S3 起供通道适配器执行动作上移，如建单后发卡） */
export interface ConversationToolCall {
  name: string;
  result: Record<string, unknown>;
}

/** LLM 内核：单次生成 + 状态机 + 兜底话术（KF=SalesLlmService 包装；mall=assistant 模块实现） */
export interface ConversationKernel {
  /** 单次生成；失败应 throw（由引擎降级链接管） */
  singleGenerate(ctx: GenerationContext): Promise<SalesLlmResponse>;
  validateTransition(current: string, suggested: string): string;
  fallbackResponse(): SalesLlmResponse;
}

/** 输出合规检查（命中 → 拦截该文本，调用方转人工） */
export interface ConversationCompliance {
  check(text: string): { ok: true } | { ok: false; words: string[] };
  fallbackReply(): string;
}

/** 引擎依赖（全部接口形状，通道无关） */
export interface ConversationEngineDeps {
  agent?: ConversationAgent;
  kernel: ConversationKernel;
  knowledge: Pick<KnowledgeService, 'retrieve' | 'formatForPrompt'>;
  /** 示例话术检索（语气学习 few-shot）；缺省（mall）不检索不注入 */
  style?: Pick<StyleExampleService, 'retrieve' | 'formatForPrompt'>;
  compliance: ConversationCompliance;
}

/** 一轮对话的通道无关入参（适配器组装，引擎纯判定零对外 I/O） */
export interface ConversationTurnInput {
  sceneKey: string;
  state: string;
  intentLevel: string;
  turnCount: number;
  messages: { role: 'user' | 'assistant'; content: string }[];
  /** 通道前置意图分类结果；缺省（如 mall v1）跳过短路，直走生成全流程 */
  route?: KfIntentResult;
  /** SALES 短路的辅助事实（适配器预查：本会话已发过产品卡），引擎据此决定落回生成 */
  salesCardAlreadySent?: boolean;
  /** 检索 query 覆盖（mall：用户消息 + 页面商品名）；缺省取最近一条用户消息 */
  retrievalQueryOverride?: string;
  /** 通道附加 prompt 段落（mall：页面商品上下文），kernel append 在知识段之后 */
  extraContext?: string;
  profileSummary?: string;
  /** 客户记忆卡段（结构化长期记忆，预渲染字符串；空/缺省则不注入） */
  memorySection?: string;
  toolsEnabled: boolean;
  /** toolsEnabled=true 时必传（工具侧身份硬绑定） */
  identity?: SelfServiceIdentity;
  clamp?: TurnClamp;
  /** 用量埋点元数据：入口生成 traceId，全链 LLM 调用共享 */
  trace?: LlmTraceMeta;
}

/** 引擎产出（归一化动作语义，零 I/O——发送/落库/状态回写全归通道适配器） */
export interface AssistantTurn {
  /** 动作语义：generate=LLM 生成链；off_topic/product_card/escalate=意图路由短路（话术由适配器按通道补齐） */
  kind: 'generate' | 'off_topic' | 'product_card' | 'escalate';
  /** 回复文本；generate=LLM/兜底话术；路由短路类为空串（适配器用通道话术） */
  reply: string;
  /** 已过状态机校验的目标状态 */
  newState: SessionState;
  intentLevel: string;
  confidence: number;
  escalateToHuman: boolean;
  escalationReason?: string;
  sendPaymentLink: boolean;
  recommendedProductId?: string;
  /** LLM 回抄的参考链接（原始透传，白名单过滤在适配器发送层） */
  references: string[];
  /** 本轮检索命中（供适配器发送参考链接卡白名单；短路类为空数组） */
  knowledgeHits: Awaited<ReturnType<KnowledgeService['retrieve']>>;
  toolCalls: ConversationToolCall[];
  toolTrace: string[];
  /** 工具循环失败已降级单次生成/兜底 */
  degradedFromTools: boolean;
  /** 合规拦截：reply 已替换为兜底话术，escalationReason=命中的词，适配器须转人工 */
  complianceBlocked: boolean;
}
