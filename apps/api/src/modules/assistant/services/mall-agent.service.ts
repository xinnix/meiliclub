import { Inject, Injectable, Logger } from '@nestjs/common';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { SettingsService } from '../../settings/settings.service';
import { ToolRegistryService } from '../../agent-runtime/services/tool-registry.service';
import type {
  ConversationAgent,
  ConversationToolCall,
  GenerationContext,
  SelfServiceIdentity,
  TurnClamp,
} from '../../conversation/types';
import { MALL_TOOL_REGISTRY } from '../assistant.tokens';
import type { SelfServiceToolContext } from '../../conversation/types';
import { MallLlmKernel } from './mall-llm-kernel';
import { MALL_JSON_RETRY_INSTRUCTION, buildMallToolProtocolSection } from './mall-skeleton';

/** 受限预算：mall 是同步 HTTP 等待，预算紧于 KF（硬上限同 KF，AgentProfile.loopParams 只能收紧） */
const MAX_TURNS = 2; // 最多 1 次工具轮 + 1 次最终输出
const TOTAL_BUDGET_MS = 20_000;
const TURN_TIMEOUT_MS = 12_000;
// 场景 clamp 上限：AgentProfile.loopParams 只能收紧不能放大（同步请求墙钟红线在代码，不在配置）
const MAX_TURNS_CAP = 5;
const TOTAL_BUDGET_CAP_MS = 60_000;
const TURN_TIMEOUT_CAP_MS = 20_000;

type MallAgentReply = Awaited<ReturnType<ConversationAgent['generate']>>;

/**
 * mall 受限工具循环（ConversationAgent 的 mall 实现）：
 * mall_assistant 场景 + MALL_TOOL_REGISTRY（仅 3 只读工具，无建单——PRD N3 不自动建单）。
 * 任何失败（未配置/超时/轮数耗尽/最终输出非 JSON）都 throw，由引擎降级链回退单次生成。
 */
@Injectable()
export class MallAgentService implements ConversationAgent {
  private readonly logger = new Logger(MallAgentService.name);

  constructor(
    private readonly kernel: MallLlmKernel,
    private readonly llmClient: LlmClientService,
    private readonly agentResolver: AgentResolverService,
    private readonly settings: SettingsService,
    @Inject(MALL_TOOL_REGISTRY) private readonly registry: ToolRegistryService,
  ) {}

  async generate(
    ctx: GenerationContext,
    identity: SelfServiceIdentity,
    clamp?: TurnClamp,
  ): Promise<MallAgentReply> {
    const resolved = await this.agentResolver.resolve('mall_assistant');
    if (!resolved.apiUrl || !resolved.apiKey) {
      throw new Error('LLM_API_URL 或 LLM_API_KEY 未配置（且场景未关联有效 LlmConfig）');
    }

    // 工具白名单（AgentProfile.tools）：null = 不限；[] = 显式全禁 → throw 走单次生成降级链
    const allow = resolved.toolAllowlist ?? undefined;
    if (allow && allow.length === 0) {
      throw new Error('工具白名单为空（tools.allow=[]），跳过工具循环');
    }
    const toolSpecs = this.registry.toToolSpecs(allow);
    if (toolSpecs.length === 0) {
      throw new Error('Mall 工具注册表为空');
    }

    const basePrompt = await this.kernel.buildSystemPrompt(ctx, resolved.profile);
    const systemPrompt = `${basePrompt}\n\n${buildMallToolProtocolSection(toolSpecs)}`;

    const maxHistory = Number(this.settings.get('LLM_MAX_HISTORY_MESSAGES') ?? '20');
    const messages: Array<Record<string, unknown>> = [
      { role: 'system', content: systemPrompt },
      ...ctx.messages.slice(-maxHistory).map((m) => ({ role: m.role, content: m.content })),
    ];

    const toolCtx: SelfServiceToolContext = {
      channel: 'MINIAPP',
      adminId: `miniapp:${identity.userId ?? `anon:${identity.anonId ?? 'unknown'}`}`,
      sessionId: identity.sessionId,
      userId: identity.userId,
      contactId: identity.contactId,
    };

    // clamp：引擎传入的场景预算 → 硬上限收紧（配置放大不了墙钟红线）
    const cfg = clamp ?? resolved.loopParams ?? {};
    const maxTurns = Math.min(Number(cfg.maxTurns ?? MAX_TURNS), MAX_TURNS_CAP);
    const totalBudgetMs = Math.min(
      Number((cfg as { totalTimeoutMs?: number }).totalTimeoutMs ?? TOTAL_BUDGET_MS),
      TOTAL_BUDGET_CAP_MS,
    );
    const turnTimeoutMs = Math.min(
      Number(cfg.turnTimeoutMs ?? TURN_TIMEOUT_MS),
      TURN_TIMEOUT_CAP_MS,
    );

    const deadline = Date.now() + totalBudgetMs;
    const toolTrace: string[] = [];
    const toolCalls: ConversationToolCall[] = [];

    for (let turn = 1; turn <= maxTurns; turn++) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('工具循环总时限耗尽');

      const assistant = await this.llmClient.chatWithTools({
        messages,
        tools: toolSpecs,
        model: resolved.model,
        temperature: resolved.temperature ?? 0.7,
        maxTokens: 1024,
        timeoutMs: Math.min(remaining, turnTimeoutMs),
        apiUrl: resolved.apiUrl,
        apiKey: resolved.apiKey,
        thinkingParam: resolved.thinkingParam,
        trace: { ...ctx.trace, sceneKey: 'mall_assistant', llmConfigId: resolved.llmConfigId },
      });

      if (assistant.toolCalls.length === 0) {
        if (!assistant.content) throw new Error('工具循环最终输出为空');
        try {
          return { ...this.kernel.parseResponse(assistant.content), toolTrace, toolCalls };
        } catch {
          const remain = deadline - Date.now();
          if (remain <= 0) throw new Error('工具循环总时限耗尽');
          this.logger.warn(`最终输出非 JSON，自纠重试: anon/user=${toolCtx.adminId}`);
          messages.push({
            role: 'assistant',
            content: assistant.content,
            ...(assistant.reasoningContent
              ? { reasoning_content: assistant.reasoningContent }
              : {}),
          });
          messages.push({ role: 'user', content: MALL_JSON_RETRY_INSTRUCTION });
          const retried = await this.llmClient.chatWithTools({
            messages,
            tools: [],
            model: resolved.model,
            temperature: 0,
            maxTokens: 1024,
            timeoutMs: Math.min(remain, turnTimeoutMs),
            apiUrl: resolved.apiUrl,
            apiKey: resolved.apiKey,
            thinkingParam: resolved.thinkingParam,
            trace: {
              ...ctx.trace,
              sceneKey: 'mall_assistant',
              llmConfigId: resolved.llmConfigId,
              props: { ...ctx.trace?.props, sub: 'json_retry' },
            },
          });
          if (!retried.content) throw new Error('自纠重试输出为空');
          return { ...this.kernel.parseResponse(retried.content), toolTrace, toolCalls };
        }
      }

      messages.push({
        role: 'assistant',
        content: assistant.content ?? null,
        ...(assistant.reasoningContent ? { reasoning_content: assistant.reasoningContent } : {}),
        tool_calls: assistant.toolCalls.map((c) => ({
          id: c.id,
          type: 'function',
          function: { name: c.name, arguments: c.arguments },
        })),
      });
      for (const call of assistant.toolCalls) {
        toolTrace.push(call.name);
        let args: unknown = call.arguments;
        try {
          args = JSON.parse(call.arguments || '{}');
        } catch {
          // 保留原串——注册表 zod 校验失败会返回自纠信息给 LLM
        }
        const { content, result } = await this.registry.execute(call.name, args, toolCtx, allow);
        toolCalls.push({ name: call.name, result });
        messages.push({ role: 'tool', tool_call_id: call.id, content });
      }
      this.logger.log(
        `工具轮完成: ctx=${toolCtx.adminId}, turn=${turn}, tools=${toolTrace.join(',')}`,
      );
    }

    throw new Error('工具循环轮数达上限，未产出最终回复');
  }
}
