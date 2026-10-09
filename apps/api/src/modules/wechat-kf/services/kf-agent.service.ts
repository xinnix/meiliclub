import { Inject, Injectable, Logger } from '@nestjs/common';
import { SettingsService } from '../../../modules/settings/settings.service';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService, LlmToolSpec } from '../../../shared/services/llm-client.service';
import { ToolRegistryService } from '../../agent-runtime/services/tool-registry.service';
import type { SalesLlmResponse } from '@wesale/shared';
import { SalesLlmService, type SalesLlmContext } from './sales-llm.service';
import { KF_TOOL_REGISTRY } from '../kf-tokens';
import type { KfToolExecContext } from './kf-customer.tools';

/** 顾客身份（服务端从会话链路解析，硬绑定注入工具上下文——LLM 不可传身份参数） */
export interface KfAgentIdentity {
  externalUserId: string;
  contactId: string;
  userId: string | null;
}

/** 出参附携实际调用过的工具名，供主回复消息 internalNote 审计 */
export type KfAgentReply = SalesLlmResponse & { toolTrace?: string[] };

// 受限预算：KF 是异步客服消息，预算远紧于 boss agent（90s/6 轮）
const MAX_TURNS = 3; // 最多 2 次工具轮 + 1 次最终输出
const TOTAL_BUDGET_MS = 30_000;
const TURN_TIMEOUT_MS = 12_000;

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

/**
 * KF 接待的非流式受限工具循环（区别于 agent-runtime 的流式 SSE agent-loop）：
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
    const toolSpecs = this.registry.toToolSpecs();
    if (toolSpecs.length === 0) {
      throw new Error('KF 工具注册表为空');
    }

    const resolved = await this.agentResolver.resolve('kf_reception');
    if (!resolved.apiUrl || !resolved.apiKey) {
      throw new Error('LLM_API_URL 或 LLM_API_KEY 未配置（且场景未关联有效 LlmConfig）');
    }
    const { apiUrl, apiKey, model, thinkingParam: thinking } = resolved;

    const basePrompt = await this.salesLlm.buildSystemPrompt(ctx, resolved.profile);
    const systemPrompt = `${basePrompt}\n\n${buildToolProtocolSection(toolSpecs)}`;

    const maxHistory = Number(this.settings.get('LLM_MAX_HISTORY_MESSAGES') ?? '20');
    const messages: Array<Record<string, unknown>> = this.salesLlm.buildChatMessages(
      systemPrompt,
      ctx.messages,
      maxHistory,
    );

    const kfCtx: KfToolExecContext = {
      adminId: `kf:${identity.externalUserId}`,
      externalUserId: identity.externalUserId,
      contactId: identity.contactId,
      userId: identity.userId,
    };

    const deadline = Date.now() + TOTAL_BUDGET_MS;
    const toolTrace: string[] = [];

    for (let turn = 1; turn <= MAX_TURNS; turn++) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('工具循环总时限耗尽');

      const assistant = await this.llmClient.chatWithTools({
        messages,
        tools: toolSpecs,
        model,
        temperature: resolved.temperature ?? 0.7,
        maxTokens: 1024,
        timeoutMs: Math.min(remaining, TURN_TIMEOUT_MS),
        apiUrl,
        apiKey,
        thinkingParam: thinking,
      });

      if (assistant.toolCalls.length === 0) {
        // 最终轮：必须输出 JSON 契约；失败 throw → 调用方回退单次生成
        if (!assistant.content) throw new Error('工具循环最终输出为空');
        const parsed = this.salesLlm.parseResponse(assistant.content);
        return { ...parsed, toolTrace };
      }

      // 工具轮：回填 assistant(tool_calls) → 逐个执行 → 回填 tool 消息
      // reasoning_content 必须原样带回（DeepSeek thinking 模式硬要求，缺失直接 400）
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
        // arguments JSON.parse 失败喂原串——注册表 zod 校验失败会返回自纠信息给 LLM
        let args: unknown = call.arguments;
        try {
          args = JSON.parse(call.arguments || '{}');
        } catch {
          // 保留原串
        }
        const { content } = await this.registry.execute(call.name, args, kfCtx);
        messages.push({ role: 'tool', tool_call_id: call.id, content });
      }
      this.logger.log(
        `工具轮完成: to=${identity.externalUserId}, turn=${turn}, tools=${assistant.toolCalls.map((c) => c.name).join(',')}`,
      );
    }

    throw new Error('工具循环轮数达上限，未产出最终回复');
  }
}
