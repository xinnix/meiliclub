import { Inject, Injectable, Logger } from '@nestjs/common';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { ToolRegistryService } from '../../agent-runtime/services/tool-registry.service';
import { runToolLoop } from '../../agent-runtime/services/agent-loop';
import { SettingsService } from '../../settings/settings.service';
import type {
  ConversationAgent,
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

/**
 * mall 受限工具循环场景壳（ConversationAgent 的 mall 实现；循环机制单源于 runToolLoop，非流式）：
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

    const toolCtx: SelfServiceToolContext = {
      channel: 'MINIAPP',
      adminId: `miniapp:${identity.userId ?? `anon:${identity.anonId ?? 'unknown'}`}`,
      sessionId: identity.sessionId,
      userId: identity.userId,
      contactId: identity.contactId,
    };

    // clamp：引擎传入的场景预算优先 → 硬上限收紧（配置放大不了墙钟红线）
    const cfg = clamp ?? resolved.loopParams ?? {};

    const result = await runToolLoop({
      llmClient: this.llmClient,
      apiUrl: resolved.apiUrl,
      apiKey: resolved.apiKey,
      model: resolved.model,
      thinkingParam: resolved.thinkingParam,
      temperature: resolved.temperature ?? 0.7,
      maxTokens: 1024,
      messages: [
        { role: 'system', content: systemPrompt },
        ...ctx.messages.slice(-maxHistory).map((m) => ({ role: m.role, content: m.content })),
      ],
      toolSpecs,
      executeTool: (name, args) => this.registry.execute(name, args, toolCtx, allow),
      clamp: {
        maxTurns: Math.min(Number(cfg.maxTurns ?? MAX_TURNS), MAX_TURNS_CAP),
        totalBudgetMs: Math.min(
          Number((cfg as { totalTimeoutMs?: number }).totalTimeoutMs ?? TOTAL_BUDGET_MS),
          TOTAL_BUDGET_CAP_MS,
        ),
        turnTimeoutMs: Math.min(Number(cfg.turnTimeoutMs ?? TURN_TIMEOUT_MS), TURN_TIMEOUT_CAP_MS),
      },
      output: {
        parse: (text) => this.kernel.parseResponse(text),
        retryInstruction: MALL_JSON_RETRY_INSTRUCTION,
      },
      trace: { ...ctx.trace, sceneKey: 'mall_assistant', llmConfigId: resolved.llmConfigId },
    });

    this.logger.log(`工具循环完成: ctx=${toolCtx.adminId}, tools=${result.toolTrace.join(',')}`);
    return {
      ...result.parsed!,
      toolTrace: result.toolTrace,
      toolCalls: result.toolCalls,
    } as MallAgentReply;
  }
}

type MallAgentReply = Awaited<ReturnType<ConversationAgent['generate']>>;
