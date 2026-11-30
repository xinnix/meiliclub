import { Injectable, Logger, Optional } from '@nestjs/common';
import { BossChatHistorySchema, type BossAgentChatEvent } from '@meiliclub/shared';
import {
  AgentResolverService,
  type ResolvedAgentLlm,
} from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { LlmTraceService } from '../../llm-trace/llm-trace.service';
import { ToolRegistryService } from './tool-registry.service';
import { runToolLoop, ToolLoopMaxTurnsError } from './agent-loop';

const SYSTEM_SKELETON = (
  today: string,
  channel: 'admin' | 'wecom' = 'admin',
) => `你是商家老板的经营数据分析助手，通过调用工具查询店铺真实数据来回答问题。

## 硬性规则
- **今日日期：${today}**。所有时间换算以它为准。
- 时间参数的两种用法（二选一，不要叠加）：
  1. preset：相对表达用这个——今天/最近一周/近 30 天 → today/7d/30d/90d。
  2. startDate + endDate：绝对区间用这个，**必填 YYYY-MM-DD 且两个都填**。
     本月 / 上个月 / 上上周 / 6 月整月 / 具体某几天 → 全部用这种。
- 绝对日期**必须自己根据今日日期算出具体 YYYY-MM-DD**，不要让用户补充。
  例：今日 2026-10-25，问「上个月」→ startDate=2026-09-01, endDate=2026-09-30；
  问「本月」→ startDate=2026-10-01, endDate=2026-10-31（或本月最后一天）。
- 工具返回的 range.label 是服务端算好的权威时间描述，**直接拿它措辞**，不要自己重写日期范围。
- 只依据工具返回的数据回答，工具没查到的就直说，绝不编造数字。
- 金额：工具返回的 Fen 是分（口径原值），Yuan 是对应的元字符串，回答时用元并保留合理精度。
- 数字要带上时间范围说明（如「近 7 天」「9 月整月」），避免歧义。
- 需要先找到用户 ID/客户 ID 的多步问题，按步骤串行调用工具。
- 回答简洁直接，先给结论再给关键数字，适合老板快速阅读。${channel === 'wecom' ? WECOM_CHANNEL_RULES : ''}`;

/**
 * 企微智能机器人通道的额外约束（仅此通道叠加，admin 聊天页行为不变）。
 * 依据官方 markdown 支持范围（智能机器人主动回复）：
 * 支持 标题/斜体/加粗/有序无序列表/引用/链接/图片/分割线/行内代码/代码块/表格。
 * 但单条消息上限 20480 字节，且手机屏幕窄 —— 表格列数需克制。
 */
const WECOM_CHANNEL_RULES = `

## 企微手机端排版（本通道专用）
- 正在企业微信手机端对话，屏幕窄。整体回答控制在 600 字以内，先给结论。
- 表格最多 3 列（如 商品/单数/金额），行数控制在 8 行以内；不要输出宽表格。
- 可用：二级/三级标题、加粗、有序/无序列表、表格、行内代码、引用。
- 不要用六级标题、HTML 标签、嵌套列表、多层次缩进（手机端渲染会乱）。
- 不要客套开场白和重复问题，直接给数据。`;

@Injectable()
export class BossAgentService {
  private readonly logger = new Logger(BossAgentService.name);

  constructor(
    private readonly agentResolver: AgentResolverService,
    private readonly toolRegistry: ToolRegistryService,
    private readonly llmClient: LlmClientService,
    /** @Optional：app 内由全局 LlmTraceModule 提供；spec 直构时缺省，埋点静默跳过 */
    @Optional() private readonly trace?: LlmTraceService,
  ) {}

  /**
   * 老板查询 Agent 主入口：解析 boss_insight 场景配置 → 跑流式工具循环（runToolLoop 单源）→ SSE 事件流。
   * 场景停用/连接缺失 → error 事件（与 welcome 降级语义一致，AgentProfile 停用即全局闸门）。
   */
  async chat(
    history: Array<{ role: 'user' | 'assistant'; content: string }>,
    admin: { id: string },
    signal: AbortSignal,
    onEvent: (event: BossAgentChatEvent) => void,
    /** 输出通道：wecom = 企微智能机器人（叠加手机端排版约束）；缺省 admin（后台页面） */
    channel: 'admin' | 'wecom' = 'admin',
  ): Promise<void> {
    const resolved = await this.agentResolver.resolve('boss_insight');
    if (!resolved.enabled || !resolved.apiUrl || !resolved.apiKey) {
      onEvent({
        type: 'error',
        message: 'AI 配置未启用，请在「AI 配置」中启用经营洞察助手并关联 LLM 接入',
      });
      return;
    }

    // 历史服务端二次校验（shared 契约：40 条 × 4000 字符，role 白名单）
    const sanitized = BossChatHistorySchema.parse(history);

    this.logger.log(
      `[boss-agent] admin=${admin.id} turns=${sanitized.length} model=${resolved.model}`,
    );

    // 工具白名单与循环预算（AgentProfile 配置；null/undefined = 存量默认）
    const allow = resolved.toolAllowlist ?? undefined;
    const loop = resolved.loopParams;

    try {
      await runToolLoop({
        llmClient: this.llmClient,
        apiUrl: resolved.apiUrl,
        apiKey: resolved.apiKey,
        model: resolved.model,
        temperature: resolved.temperature ?? 0.5,
        maxTokens: 4096,
        messages: [
          { role: 'system', content: this.buildSystemPrompt(resolved, channel) },
          ...sanitized,
        ],
        toolSpecs: this.toolRegistry.toToolSpecs(allow),
        toolLabels: Object.fromEntries(
          this.toolRegistry
            .list()
            .filter((d) => !allow || allow.includes(d.name))
            .map((d) => [d.name, d.label]),
        ),
        executeTool: (name, rawArgs) =>
          this.toolRegistry.execute(name, rawArgs, { adminId: admin.id }, allow),
        clamp: {
          maxTurns: loop?.maxTurns ?? 6,
          totalBudgetMs: loop?.totalTimeoutMs ?? 90_000,
          turnTimeoutMs: 60_000,
        },
        streaming: true,
        onEvent,
        signal,
        // 门面单步埋点（CHAT_WITH_TOOLS 行）+ 轮级行（AGENT_LOOP，traceId 全轮共享）
        trace: {
          sceneKey: resolved.sceneKey,
          llmConfigId: resolved.llmConfigId,
          refType: 'adminUser',
          refId: admin.id,
        },
        traceSink: (draft) => this.trace?.record(draft),
      });
    } catch (err) {
      // 轮数耗尽：面向老板的引导文案（原 runAgentLoop 语义），其余错误交由 controller 兜底
      if (err instanceof ToolLoopMaxTurnsError) {
        onEvent({ type: 'error', message: '本次分析轮数达上限，请缩小问题范围后重试' });
        return;
      }
      throw err;
    }
  }

  /** 代码骨架 + persona 叠加段（沿用 KF/copilot 的 `## 人设与语气` 模式，运营单源） */
  private buildSystemPrompt(
    resolved: ResolvedAgentLlm,
    channel: 'admin' | 'wecom' = 'admin',
  ): string {
    const skeleton = SYSTEM_SKELETON(new Date().toISOString().slice(0, 10), channel);
    if (resolved.personaPrompt?.trim()) {
      return `${skeleton}\n\n## 人设与语气（运营配置，优先遵守）\n${resolved.personaPrompt.trim()}`;
    }
    return skeleton;
  }
}
