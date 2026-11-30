import { Inject, Injectable, Logger } from '@nestjs/common';
import { SettingsService } from '../../../modules/settings/settings.service';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService, LlmToolSpec } from '../../../shared/services/llm-client.service';
import { ToolRegistryService } from '../../agent-runtime/services/tool-registry.service';
import { runToolLoop } from '../../agent-runtime/services/agent-loop';
import type { SalesLlmResponse } from '@meiliclub/shared';
import { SalesLlmService, type SalesLlmContext } from './sales-llm.service';
import { KF_TOOL_REGISTRY } from '../kf-tokens';
import type { KfToolExecContext } from './kf-customer.tools';
import type { ConversationToolCall } from '../../conversation/types';

/** 顾客身份（服务端从会话链路解析，硬绑定注入工具上下文——LLM 不可传身份参数） */
export interface KfAgentIdentity {
  externalUserId: string;
  contactId: string;
  userId: string | null;
  /** 发卡通道与会话归属（打包建单工具消费） */
  openKfId: string;
  sessionId: string;
}

/** 出参附携实际调用过的工具名与调用结果（S3：发卡上移由适配器按 toolCalls 投递） */
export type KfAgentReply = SalesLlmResponse & {
  toolTrace?: string[];
  toolCalls?: ConversationToolCall[];
};

// 受限预算：KF 是异步客服消息，预算远紧于 boss agent（90s/6 轮）
const MAX_TURNS = 3; // 最多 2 次工具轮 + 1 次最终输出
const TOTAL_BUDGET_MS = 30_000;
const TURN_TIMEOUT_MS = 12_000;
// 场景 clamp 上限：AgentProfile.loopParams 只能收紧不能放大 KF 预算（异步客服墙钟红线在代码，不在配置）
const MAX_TURNS_CAP = 5;
const TOTAL_BUDGET_CAP_MS = 60_000;
const TURN_TIMEOUT_CAP_MS = 20_000;

/** 最终回复 JSON 契约与工具规则的协议段（append 在骨架尾部，与 persona 叠加同构，不改坏骨架内协议） */
function buildToolProtocolSection(toolSpecs: LlmToolSpec[]): string {
  const toolLines = toolSpecs
    .map((t) => `- ${t.function.name}：${t.function.description}`)
    .join('\n');
  return `## 自助查询工具（当前顾客本人数据）
你可以调用以下工具查询当前咨询顾客本人的真实数据：
${toolLines}

工具使用规则：
- 入参无需也不能传顾客标识，系统自动定位当前咨询顾客本人
- 涉及顾客订单、物流、积分、消费的问题，必须先调用工具获取真实数据，禁止凭记忆编造或推测数字
- 工具返回 bound:false 时，说明顾客未绑定小程序账号，请自然地向顾客解释并引导其进入小程序登录后查询
- 查询完成后，最终回复必须且只能输出一个 JSON 对象（不调用工具直接回答时同样如此），字段固定为：reply（回复文本）、newState（状态）、intentLevel（意向等级）、sendPaymentLink、escalateToHuman、confidence、recommendedProductId、escalationReason、references
- references 字段：若回复内容依据了「知识库参考资料」中的条目，从该段落各条目括号内给出的参考链接中原样挑选（字符串数组，最多 2 条）；没有合适链接则为空数组。只能原样使用参考资料中出现的 URL，禁止编造、拼接或修改链接`;
}

/** 最终输出非 JSON 时的自纠指令（寒暄类裸话术是高发失败形态） */
const JSON_RETRY_INSTRUCTION =
  '你上一条回复没有按约定输出 JSON 对象。请重新输出：必须且只能输出一个 JSON 对象，字段固定为 reply、newState、intentLevel、sendPaymentLink、escalateToHuman、confidence、recommendedProductId、escalationReason、references，除 JSON 外不要输出任何其他文字。';

/**
 * KF 接待的受限工具循环场景壳（循环机制单源于 agent-runtime runToolLoop，非流式）：
 * 输出仍是 SalesLlmResponse JSON 契约，executeAutoReply 9 步管线除 LLM 调用块外零改动。
 * 任何失败（未配置/超时/轮数耗尽/最终输出非 JSON）都 throw，由调用方回退单次生成。
 */
@Injectable()
export class KfAgentService {
  private readonly logger = new Logger(KfAgentService.name);

  constructor(
    private readonly salesLlm: SalesLlmService,
    private readonly llmClient: LlmClientService,
    private readonly agentResolver: AgentResolverService,
    private readonly settings: SettingsService,
    @Inject(KF_TOOL_REGISTRY) private readonly registry: ToolRegistryService,
  ) {}

  async generateReplyWithTools(
    ctx: SalesLlmContext,
    identity: KfAgentIdentity,
  ): Promise<KfAgentReply> {
    if (this.settings.get('KF_TOOLS_ENABLED') === 'false') {
      throw new Error('KF_TOOLS_ENABLED=false');
    }
    const resolved = await this.agentResolver.resolve('kf_reception');
    if (!resolved.apiUrl || !resolved.apiKey) {
      throw new Error('LLM_API_URL 或 LLM_API_KEY 未配置（且场景未关联有效 LlmConfig）');
    }
    const { apiUrl, apiKey, model, thinkingParam: thinking } = resolved;

    // 工具白名单（AgentProfile.tools）：null = 不限；[] = 显式全禁 → throw 走单次生成降级链
    const allow = resolved.toolAllowlist ?? undefined;
    if (allow && allow.length === 0) {
      throw new Error('工具白名单为空（tools.allow=[]），跳过工具循环');
    }
    const toolSpecs = this.registry.toToolSpecs(allow);
    if (toolSpecs.length === 0) {
      throw new Error('KF 工具注册表为空');
    }

    const basePrompt = await this.salesLlm.buildSystemPrompt(ctx, resolved.profile);
    const systemPrompt = `${basePrompt}\n\n${buildToolProtocolSection(toolSpecs)}`;

    const maxHistory = Number(this.settings.get('LLM_MAX_HISTORY_MESSAGES') ?? '20');

    const kfCtx: KfToolExecContext = {
      adminId: `kf:${identity.externalUserId}`,
      externalUserId: identity.externalUserId,
      contactId: identity.contactId,
      userId: identity.userId,
      openKfId: identity.openKfId,
      sessionId: identity.sessionId,
    };

    const loopCfg = resolved.loopParams;

    const result = await runToolLoop<SalesLlmResponse>({
      llmClient: this.llmClient,
      apiUrl,
      apiKey,
      model,
      thinkingParam: thinking,
      temperature: resolved.temperature ?? 0.7,
      maxTokens: 2048,
      messages: this.salesLlm.buildChatMessages(systemPrompt, ctx.messages, maxHistory),
      toolSpecs,
      executeTool: (name, args) => this.registry.execute(name, args, kfCtx, allow),
      clamp: {
        maxTurns: Math.min(loopCfg?.maxTurns ?? MAX_TURNS, MAX_TURNS_CAP),
        totalBudgetMs: Math.min(loopCfg?.totalTimeoutMs ?? TOTAL_BUDGET_MS, TOTAL_BUDGET_CAP_MS),
        turnTimeoutMs: Math.min(loopCfg?.turnTimeoutMs ?? TURN_TIMEOUT_MS, TURN_TIMEOUT_CAP_MS),
      },
      output: {
        parse: (text) => this.salesLlm.parseResponse(text),
        retryInstruction: JSON_RETRY_INSTRUCTION,
      },
      trace: { ...ctx.trace, sceneKey: 'kf_reception', llmConfigId: resolved.llmConfigId },
    });

    this.logger.log(
      `工具循环完成: to=${identity.externalUserId}, turns=${result.toolTrace.length > 0 ? 'with tools' : 'direct'}, tools=${result.toolTrace.join(',')}`,
    );
    return { ...result.parsed!, toolTrace: result.toolTrace, toolCalls: result.toolCalls };
  }
}
