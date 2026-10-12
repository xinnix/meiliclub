import { Injectable, Logger, Optional } from '@nestjs/common';
import { BossChatHistorySchema, type BossAgentChatEvent } from '@wesale/shared';
import {
  AgentResolverService,
  type ResolvedAgentLlm,
} from '../../../shared/services/agent-resolver.service';
import { runAgentLoop } from './agent-loop';
import { LlmTraceService } from '../../llm-trace/llm-trace.service';
import { ToolRegistryService } from './tool-registry.service';

const SYSTEM_SKELETON = (
  today: string,
) => `你是商家老板的经营数据分析助手，通过调用工具查询店铺真实数据来回答问题。

## 硬性规则
- 今日日期：${today}。涉及「今天/最近/上周」的时间问题，用工具的时间参数（preset）表达，不要自己换算日期。
- 只依据工具返回的数据回答，工具没查到的就直说，绝不编造数字。
- 金额：工具返回的 Fen 是分（口径原值），Yuan 是对应的元字符串，回答时用元并保留合理精度。
- 数字要带上时间范围说明（如「近 7 天」），避免歧义。
- 需要先找到用户 ID/客户 ID 的多步问题，按 步骤串行调用工具。
- 回答简洁直接，先给结论再给关键数字，适合老板快速阅读。`;

@Injectable()
export class BossAgentService {
  private readonly logger = new Logger(BossAgentService.name);

  constructor(
    private readonly agentResolver: AgentResolverService,
    private readonly toolRegistry: ToolRegistryService,
    /** @Optional：app 内由全局 LlmTraceModule 提供；spec 直构时缺省，埋点静默跳过 */
    @Optional() private readonly trace?: LlmTraceService,
  ) {}

  /**
   * 老板查询 Agent 主入口：解析 boss_insight 场景配置 → 跑 agent loop → SSE 事件流。
   * 场景停用/连接缺失 → error 事件（与 welcome 降级语义一致，AgentProfile 停用即全局闸门）。
   */
  async chat(
    history: Array<{ role: 'user' | 'assistant'; content: string }>,
    admin: { id: string },
    signal: AbortSignal,
    onEvent: (event: BossAgentChatEvent) => void,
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

    await runAgentLoop({
      apiUrl: resolved.apiUrl,
      apiKey: resolved.apiKey,
      model: resolved.model,
      systemPrompt: this.buildSystemPrompt(resolved),
      history: sanitized,
      toolSpecs: this.toolRegistry.toToolSpecs(allow),
      toolLabels: Object.fromEntries(
        this.toolRegistry
          .list()
          .filter((d) => !allow || allow.includes(d.name))
          .map((d) => [d.name, d.label]),
      ),
      executeTool: (name, rawArgs) =>
        this.toolRegistry.execute(name, rawArgs, { adminId: admin.id }, allow),
      signal,
      temperature: resolved.temperature ?? 0.5,
      maxTurns: loop?.maxTurns,
      timeoutMs: loop?.totalTimeoutMs,
      onEvent,
      // 用量埋点：每轮一行（trace 服务收口）；traceId 由 loop 内部生成全轮共享
      trace: {
        sceneKey: resolved.sceneKey,
        llmConfigId: resolved.llmConfigId,
        refType: 'adminUser',
        refId: admin.id,
      },
      traceSink: (draft) => this.trace?.record(draft),
    });
  }

  /** 代码骨架 + persona 叠加段（沿用 KF/copilot 的 `## 人设与语气` 模式，运营单源） */
  private buildSystemPrompt(resolved: ResolvedAgentLlm): string {
    const skeleton = SYSTEM_SKELETON(new Date().toISOString().slice(0, 10));
    if (resolved.personaPrompt?.trim()) {
      return `${skeleton}\n\n## 人设与语气（运营配置，优先遵守）\n${resolved.personaPrompt.trim()}`;
    }
    return skeleton;
  }
}
