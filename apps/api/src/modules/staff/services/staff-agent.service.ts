import { Injectable, Inject, Logger, Optional } from '@nestjs/common';
import {
  StaffChatHistorySchema,
  type StaffCard,
  type StaffChatActionKey,
  type StaffChatEvent,
  type StaffChatHistory,
  type StaffChatSyncResponse,
} from '@meiliclub/shared';
import {
  AgentResolverService,
  type ResolvedAgentLlm,
} from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { LlmTraceService } from '../../llm-trace/llm-trace.service';
import { ToolRegistryService } from '../../agent-runtime/services/tool-registry.service';
import { runToolLoop, ToolLoopMaxTurnsError } from '../../agent-runtime/services/agent-loop';
import type { ToolExecContext } from '../../agent-runtime/tools/types';
import { clampToolResult, safeCards } from '../tools/staff-mono.tools';
import { StaffAgentAuditService } from './staff-agent-audit.service';
import { STAFF_TOOL_REGISTRY, type StaffIdentity } from '../staff.tokens';

/**
 * 预算 CAP（拆分方案 §4.5 默认：5 轮 / 总 60 秒 / 单轮 20 秒）。
 * AgentProfile.loopParams 只能收紧不能放大（min 收敛）。
 */
const CAP_MAX_TURNS = 5;
const CAP_TOTAL_BUDGET_MS = 60_000;
const CAP_TURN_TIMEOUT_MS = 20_000;

const SYSTEM_SKELETON = (
  today: string,
) => `你是罗丽芬员工端 AI 工作助手「小芬」，服务总部、经销商、美导、门店店长与美容师的日常工作。你可以通过系统工具完成以下工作：
- **库存与流转**：查询产品库存与低库存预警（query_inventory）、查询收发货与在途流转单（query_transfers）。
- **顾客与记忆**：搜索顾客（search_customers）、查看顾客全貌摘要（get_customer）、查询顾客一物一码活动记录（query_customer_activity）、记录顾客偏好/禁忌等要点（save_memory，写入后为待确认状态，需提醒员工在顾客页确认生效）。
- **任务协作**：创建跟进任务（create_tasks）、催办任务（urge_task）、任务改期（reschedule_task）（均按服务端角色权限校验，本人身份不可执行）。
- **业绩与经营**：将员工口述整理为业绩登记草稿（draft_performance，只出草稿不代提交，须员工在业绩页核对提交）、查询门店健康度五维评分与趋势（query_store_health，T+1 快照口径）。

## 表达规范
- 使用清晰简洁的中文回复，先给结论再给关键明细，避免冗长寒暄，适合手机端快速阅读。
- 善用结构化 Markdown：**加粗关键数字与核心结论**，多条信息用简明分点列表呈现。
- 库存数量单位用「件」；流转单说清「单号、从哪到哪、什么状态」；门店健康度说清数据日、分档与核心维度。

## 硬性安全规则
- **今日日期：${today}**。涉及「今天/昨天/本周/周五」等时间表述一律以它为准。
- 只依据工具返回的真实数据回答，工具没查到或暂无数据时如实说明，绝不编造数字或事实。
- 你能查看的数据范围与可执行的操作权限由服务端按登录身份强制解析，工具入参里没有也不需要范围参数；遇到范围外或无权限请求时，礼貌说明「这超出了您的数据范围或当前角色权限」。
- 绝不输出真实手机号等个人敏感信息；过敏/健康类顾客记忆（TABOO）写入前须核对准确并提醒员工确认。
- 与门店经营、顾客服务、货品及任务协作无关的话题，简短礼貌说明你的工作职责并引导回到工作问题。`;

/** 工具调用 → 前端跳转动作（语义键，URL 白名单在 staffapp 端映射） */
const ACTION_BY_TOOL: Record<string, { key: StaffChatActionKey; label: string }> = {
  query_transfers: { key: 'go_receive_list', label: '去收货管理' },
  query_store_health: { key: 'go_store_health', label: '查看门店健康度' },
  create_tasks: { key: 'go_tasks', label: '查看任务列表' },
  urge_task: { key: 'go_tasks', label: '查看任务列表' },
  reschedule_task: { key: 'go_tasks', label: '查看任务列表' },
  search_customers: { key: 'go_customers', label: '查看顾客列表' },
  get_customer: { key: 'go_customers', label: '查看顾客列表' },
  save_memory: { key: 'go_customers', label: '查看顾客列表' },
  draft_performance: { key: 'go_performance_register', label: '去登记业绩' },
};

/** 循环产出（流式/同步共用）：正文 + 数据卡 + 动作 */
export interface StaffAgentRunResult {
  reply: string;
  attachments: StaffCard[];
  actions: Array<{ key: StaffChatActionKey; label: string }>;
  toolTrace: string[];
  /** 工具调用明细（运行审计 actions 行；args 不入审计，避免敏感信息） */
  toolCalls: Array<{ name: string; result: Record<string, unknown> }>;
  usage: { inputTokens: number | null; outputTokens: number | null };
}

/**
 * 员工端助手场景壳（staff_chat，STAFFAPP 渠道）。
 *
 * 循环单源 runToolLoop 不改；本壳只做：场景解析 → prompt 组装 → 事件编排
 * （stage → tool_start/end → delta → 带附件的 done）→ 工具出参裁剪与卡片提取。
 * P0 无状态：历史由前端携带（StaffChatHistorySchema 二次校验），不落库。
 */
@Injectable()
export class StaffAgentService {
  private readonly logger = new Logger(StaffAgentService.name);

  constructor(
    private readonly agentResolver: AgentResolverService,
    /** 员工端专用注册表实例（STAFF_TOOL_REGISTRY 提供，只注册员工工具；与 admin 注册表物理隔离） */
    @Inject(STAFF_TOOL_REGISTRY) private readonly registry: ToolRegistryService,
    private readonly llmClient: LlmClientService,
    /** @Optional：spec 直构时缺省，埋点静默跳过（与 BossAgentService 同款） */
    @Optional() private readonly trace?: LlmTraceService,
    /** @Optional：spec 直构时缺省，审计静默跳过；app 内由 StaffModule 提供 */
    @Optional() private readonly audit?: StaffAgentAuditService,
  ) {}

  /** 流式主入口：事件序 stage → tool_start/tool_end* → delta* → done(带 attachments/actions)；失败转 error 事件 */
  async chatStream(
    history: StaffChatHistory,
    staff: StaffIdentity,
    signal: AbortSignal,
    onEvent: (event: StaffChatEvent) => void,
  ): Promise<void> {
    try {
      // 四拍第一拍：阶段提示（后续 tool_start/done 由内核与 run 合成下发）
      onEvent({ type: 'stage', text: '正在查询数据…' });
      const result = await this.run(history, staff, signal, true, (event) => {
        // 内核的裸 done 拦下，由下方统一合成带附件的 done（四拍编排的收尾拍）
        if (event.type !== 'done') onEvent(event as StaffChatEvent);
      });
      // 收尾拍：带数据卡与跳转动作的 done（空数组按契约省略）
      onEvent({
        type: 'done',
        ...(result.attachments.length > 0 ? { attachments: result.attachments } : {}),
        ...(result.actions.length > 0 ? { actions: result.actions } : {}),
        usage: result.usage,
      });
    } catch (err) {
      if (err instanceof ToolLoopMaxTurnsError) {
        onEvent({ type: 'error', message: '这次没能查完，请缩小问题再试' });
        return;
      }
      if (err instanceof StaffNotEnabledError) {
        onEvent({ type: 'error', message: err.message });
        return;
      }
      throw err;
    }
  }

  /** 同步端点（低版本微信兜底）：一问一答，返回结构与流式 done 同名 */
  async chatSync(history: StaffChatHistory, staff: StaffIdentity): Promise<StaffChatSyncResponse> {
    try {
      const result = await this.run(history, staff, undefined, false);
      return { reply: result.reply, attachments: result.attachments, actions: result.actions };
    } catch (err) {
      if (err instanceof ToolLoopMaxTurnsError) {
        return { reply: '这次没能查完，请缩小问题再试' };
      }
      throw err;
    }
  }

  /**
   * 共用执行段：每次运行落一条审计（staff_agent_runs + 工具调用 actions）。
   * 审计 best-effort：失败不改变返回值与异常行为（拆分方案 §4.5）。
   */
  private async run(
    history: StaffChatHistory,
    staff: StaffIdentity,
    signal: AbortSignal | undefined,
    streaming: boolean,
    onEvent?: Parameters<typeof runToolLoop>[0]['onEvent'],
  ): Promise<StaffAgentRunResult> {
    const startedAt = Date.now();
    let status: 'SUCCESS' | 'ERROR' | 'DEGRADED' = 'SUCCESS';
    let result: StaffAgentRunResult | undefined;
    let error: string | undefined;
    try {
      result = await this.execute(history, staff, signal, streaming, onEvent);
      return result;
    } catch (err) {
      status = err instanceof StaffNotEnabledError ? 'DEGRADED' : 'ERROR';
      error = (err as Error).message;
      throw err;
    } finally {
      void this.audit
        ?.recordRun({
          staff,
          sceneKey: 'staff_chat',
          status,
          latencyMs: Date.now() - startedAt,
          toolNames: result?.toolTrace ?? [],
          inputTokens: result?.usage.inputTokens ?? null,
          outputTokens: result?.usage.outputTokens ?? null,
          resultSummary: result?.reply ?? null,
          error: error ?? null,
          refType: 'staffAccount',
          refId: staff.accountId,
          actions: (result?.toolCalls ?? []).map((call) => ({
            toolName: call.name,
            status: 'EXECUTED' as const,
            result: JSON.stringify(call.result ?? {}).slice(0, 1000),
          })),
        })
        .catch(() => undefined);
    }
  }

  /** 场景解析 → 校验 → 循环 → 卡片/动作合成 */
  private async execute(
    history: StaffChatHistory,
    staff: StaffIdentity,
    signal: AbortSignal | undefined,
    streaming: boolean,
    onEvent?: Parameters<typeof runToolLoop>[0]['onEvent'],
  ): Promise<StaffAgentRunResult> {
    const resolved = await this.agentResolver.resolve('staff_chat');
    if (!resolved.enabled || !resolved.apiUrl || !resolved.apiKey) {
      throw new StaffNotEnabledError('AI 助手未启用，请在管理端「AI 配置」中启用员工端助手');
    }

    // 历史服务端二次校验（shared 契约：20 条 × 2000 字符，role 白名单）
    const sanitized = StaffChatHistorySchema.parse(history);
    this.logger.log(
      `[staff-agent] staff=${staff.staffExtId}(${staff.scope}) turns=${sanitized.length} model=${resolved.model}`,
    );

    const allow = resolved.toolAllowlist ?? undefined;
    const ctx: ToolExecContext = {
      adminId: staff.accountId,
      staffExtId: staff.staffExtId,
      // M5-T 写操作工具（create_tasks）：会话身份进 ctx，工具侧构造 StaffIdentity 走同一收窄逻辑
      staffScope: staff.scope,
      staffDealerId: staff.dealerId,
      staffName: staff.name,
      staffIdentities: staff.identities,
    };
    const loop = resolved.loopParams;

    const result = await runToolLoop({
      llmClient: this.llmClient,
      apiUrl: resolved.apiUrl,
      apiKey: resolved.apiKey,
      model: resolved.model,
      temperature: resolved.temperature ?? 0.5,
      maxTokens: 2048,
      messages: [
        { role: 'system', content: this.buildSystemPrompt(resolved, staff) },
        ...sanitized,
      ],
      toolSpecs: this.registry.toToolSpecs(allow),
      toolLabels: Object.fromEntries(
        this.registry
          .list()
          .filter((d) => !allow || allow.includes(d.name))
          .map((d) => [d.name, d.label]),
      ),
      executeTool: async (name, rawArgs) => {
        const out = await this.registry.execute(name, rawArgs, ctx, allow);
        if (out.ok) {
          // 出参双保险裁剪：content 与结构化 result 同步压缩（防长结果爆上下文）
          const clamped = clampToolResult(out.result);
          return { ok: out.ok, content: JSON.stringify(clamped), result: clamped };
        }
        return out;
      },
      clamp: {
        maxTurns: Math.min(CAP_MAX_TURNS, loop?.maxTurns ?? CAP_MAX_TURNS),
        totalBudgetMs: Math.min(CAP_TOTAL_BUDGET_MS, loop?.totalTimeoutMs ?? CAP_TOTAL_BUDGET_MS),
        turnTimeoutMs: loop?.turnTimeoutMs
          ? Math.min(CAP_TURN_TIMEOUT_MS, loop.turnTimeoutMs)
          : CAP_TURN_TIMEOUT_MS,
      },
      streaming,
      onEvent,
      signal,
      trace: {
        sceneKey: resolved.sceneKey,
        llmConfigId: resolved.llmConfigId,
        refType: 'staffAccount',
        refId: staff.accountId,
      },
      traceSink: (draft) => this.trace?.record(draft),
    });

    // 数据卡与动作：按工具调用顺序合并所有合法卡片（最多 3 张），动作按 key 去重（最多 2 条）
    const attachments: StaffCard[] = [];
    const actions = new Map<StaffChatActionKey, { key: StaffChatActionKey; label: string }>();
    for (const call of result.toolCalls) {
      const cards = safeCards(call.result?.cards);
      if (cards.length > 0 && attachments.length < 3) {
        attachments.push(...cards.slice(0, 3 - attachments.length));
      }
      const action = ACTION_BY_TOOL[call.name];
      if (action && !actions.has(action.key)) {
        actions.set(action.key, action);
      }
    }

    return {
      reply: result.content,
      attachments,
      actions: [...actions.values()].slice(0, 2),
      toolTrace: result.toolTrace,
      toolCalls: result.toolCalls,
      usage: result.usage,
    };
  }

  /** 代码骨架 + persona 叠加段（沿用 `## 人设与语气` 运营单源模式） */
  private buildSystemPrompt(resolved: ResolvedAgentLlm, staff: StaffIdentity): string {
    // 角色口吻注脚：按 scope × identities 区分 5 种岗位（范围仍由服务端解析，不靠提示词管控）
    const identities = Array.isArray(staff.identities) ? staff.identities : [];
    const roleHint =
      staff.scope === 'HQ'
        ? '当前服务对象是总部管理员，回答口径为全辖区汇总与跨店对比。'
        : staff.scope === 'DEALER'
          ? '当前服务对象是区域经销商，回答口径为其辖区（本级及下辖门店）经营、库存与任务进展。'
          : staff.scope === 'STORE'
            ? '当前服务对象是门店店长，回答口径为本店库存、顾客、员工任务与门店健康度。'
            : identities.includes('guide')
              ? '当前服务对象是美导，回答口径为其负责辖区门店健康度、巡店辅导与口述业绩整理；任务建单/催办/改期仅店长及以上可用。'
              : '当前服务对象是门店美容师，回答口径为本人跟进顾客、本店货品与日常回访；任务建单/催办/改期仅店长及以上可用。';
    const skeleton = `${SYSTEM_SKELETON(new Date().toISOString().slice(0, 10))}\n- ${roleHint}`;
    if (resolved.personaPrompt?.trim()) {
      return `${skeleton}\n\n## 人设与语气（运营配置，优先遵守）\n${resolved.personaPrompt.trim()}`;
    }
    return skeleton;
  }
}

/** 场景未启用/未配置：controller 捕获后转 error 事件或 503（与 boss 的降级语义同向） */
export class StaffNotEnabledError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StaffNotEnabledError';
  }
}
