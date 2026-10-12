import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { KfPipelineDoc } from '@wesale/shared';
import { KfPipelineDocSchema, KF_DEFAULT_PIPELINE_STEPS } from '@wesale/shared';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import type { ToolRegistryService } from '../../agent-runtime/services/tool-registry.service';

/** assistant 输出契约：steps + 设计说明（≤5 条） */
const AssistantOutputSchema = z.object({
  steps: z.unknown(),
  notes: z.array(z.string()).max(5).catch([]).optional(),
});

/** 12 种步骤类型参数表（shared KfPipelineStepSchema 文字化；改动两处同步） */
const STEP_TYPE_TABLE = `| type | 可配字段 | 说明 |
|---|---|---|
| intent | （零参） | LLM 意图分类（OFF_TOPIC/CONSULT/SALES/AFTERSALE/UNKNOWN），写 ctx.route |
| keywordScan | keywords(1-50 词), reply{kind:'setting',key,fallback}或{kind:'literal',text} | 关键词命中→转人工短路 |
| queryFix | enabled(默认false), historyWindow(2-12), timeoutMs(3000-15000) | 检索查询改写（受 scenario kf_query_fix 控制） |
| knowledgeRetrieve | topK(1-10,默认5) | 知识库检索，命中供 references 白名单 |
| toolCall | tool(见工具清单), args(对象), outputKey, onFailure('continue'\\|'abort') | 确定性工具步（身份服务端注入） |
| generate | mode('toolLoopFirst'\\|'singleOnly') | LLM 生成（工具循环优先→单次→兜底三级降级） |
| branch | cases(1-5): {when: 意图数组, steps(1-6)} | 按意图分支；path 内禁再嵌 branch；未命中 case 落回后续步骤 |
| offTopicReply | text(同 reply 形状) | 无关话题固定话术（对外发送） |
| productCardReply | guide(同 reply 形状) | 销售意向引导语+产品卡（对外发送） |
| escalate | reply(同 reply 形状), reasonSource('intent'\\|'llm') | 转人工（对外发送） |
| deliverReply | （协议保留，零参） | 发送 generate 产物（文本/链接卡/订单卡五连） |
| persistTurn | （协议保留，零参） | 消息落库 + 会话状态回写 |`;

/** 结构不变式（shared superRefine 文字化） */
const INVARIANTS = `- generate、deliverReply、persistTurn 各必须恰好出现 1 次，顺序固定 generate → deliverReply → persistTurn
- intent / queryFix / keywordScan 至多 1 次且必须在 generate 之前
- toolCall 至多 3 次且必须在 generate 之前
- branch 内 path 最多 6 步且禁止再嵌 branch；整个 steps 数组上限 12 步
- 意图可选值：OFF_TOPIC, CONSULT, SALES, AFTERSALE, UNKNOWN`;

/**
 * 接待管线编辑 AI 助手（B6）：自然语言 → 生成/修改管线 steps JSON。
 * LLM 只产配置不执行——产出过 KfPipelineDocSchema 硬校验（校验-修复循环 ≤3 次），
 * 由前端 diff 预览 + 人工确认后走既有保存路径（乐观锁+权限），不触碰 AgentPipeline 表。
 */
@Injectable()
export class PipelineAssistantService {
  constructor(
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
  ) {}

  async composeSteps(
    input: { request: string; currentSteps?: KfPipelineDoc },
    kfRegistry: ToolRegistryService,
  ): Promise<{ steps: KfPipelineDoc['steps']; notes: string[] }> {
    const llm = await this.agentResolver.resolve('pipeline_assistant');
    if (!llm.enabled) {
      throw new Error('AI 助手场景未启用（管理后台「Agent 配置」新增 pipeline_assistant 并启用）');
    }
    if (!this.llmClient.isConfigured({ apiUrl: llm.apiUrl, apiKey: llm.apiKey })) {
      throw new Error('LLM 未配置（平台参数 LLM_API_URL/LLM_API_KEY）');
    }

    // 用量埋点：一次编排 = 一个 traceId，校验-修复循环各行以 props.attempt 区分
    const trace = {
      traceId: randomUUID(),
      sceneKey: 'pipeline_assistant',
      llmConfigId: llm.llmConfigId,
    };

    const toolDigest = kfRegistry
      .list()
      .map((d) => `- ${d.name}：${d.description}`)
      .join('\n');
    const messages = buildAssistantMessages(input.request, input.currentSteps, toolDigest);

    // 校验-修复循环：1 次生成 + ≤2 轮 zod 错误回喂
    let lastIssues = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      const raw = await this.llmClient.chatJson({
        messages,
        model: llm.model,
        temperature: 0.2,
        maxTokens: 2000,
        timeoutMs: 30_000,
        apiUrl: llm.apiUrl,
        apiKey: llm.apiKey,
        thinkingParam: llm.thinkingParam,
        trace: { ...trace, props: { attempt: attempt + 1 } },
      });
      const parsed = safeParseJsonObject(stripCodeFence(raw));
      // KfPipelineDoc = { steps: [...] }：assistant 输出契约的外层就是 doc，notes 为附加键（zod 默认剥离）
      const r = KfPipelineDocSchema.safeParse({ steps: parsed?.steps });
      if (r.success) {
        const notes = AssistantOutputSchema.parse(parsed).notes ?? [];
        return { steps: r.data.steps, notes };
      }
      lastIssues = r.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
        .join('；');
      messages.push({ role: 'assistant', content: raw });
      messages.push({
        role: 'user',
        content: `你的输出未通过结构校验：${lastIssues}。请重新输出完整 JSON（{"steps": [...], "notes": [...]}），不要解释，不要输出 JSON 以外的内容。`,
      });
    }
    throw new Error(`AI 连续 3 次未生成合法管线结构，请调整描述后重试（最后错误：${lastIssues}）`);
  }
}

/** system prompt 组装（纯函数导出供测试） */
export function buildAssistantMessages(
  request: string,
  currentSteps: KfPipelineDoc | undefined,
  kfToolDigest: string,
): Array<{ role: string; content: string }> {
  const currentSection = currentSteps
    ? `\n## 当前管线（用户要求在其基础上修改；保持未提及部分不变）\n${JSON.stringify(currentSteps.steps, null, 2)}\n`
    : '';
  const system = `你是「微信客服接待管线」的配置助手。根据用户的自然语言需求，生成或修改接待管线的步骤编排（JSON）。

## 步骤类型全集（封闭集，只能用这些 type）
${STEP_TYPE_TABLE}

## 结构不变式（硬约束，违反即校验失败）
${INVARIANTS}

## toolCall 可用工具清单（仅以下工具可用于 toolCall 步；其他注册表工具不可用于接待管线）
${kfToolDigest || '（无）'}

## 默认管线示例
${JSON.stringify(KF_DEFAULT_PIPELINE_STEPS)}
${currentSection}
## 输出契约
只输出一个 JSON 对象：{"steps": [步骤数组], "notes": ["设计说明，最多 5 条"]}。不要输出任何其他内容。`;

  return [
    { role: 'system', content: system },
    { role: 'user', content: request },
  ];
}

/** 剥离 LLM 输出的 markdown 代码围栏（```json ... ```） */
export function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const m = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(trimmed);
  return m ? m[1].trim() : trimmed;
}

function safeParseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
