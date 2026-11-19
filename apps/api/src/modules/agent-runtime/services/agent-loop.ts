import { randomUUID } from 'node:crypto';
import type {
  LlmCallTrace,
  LlmClientService,
  LlmThinkingParam,
  LlmToolSpec,
} from '../../../shared/services/llm-client.service';
import type { LlmCallLogDraft } from '../../llm-trace/llm-trace.service';

/**
 * 统一 agent 工具循环内核（三场景单源：Boss 流式深查询 / KF 非流式接待 / mall 非流式导购）。
 *
 * 机制一份：LLM 单步（流式/非流式）→ 无 tool_calls 则产出最终输出（JSON 契约可自纠一次）
 * → 有则执行工具回填循环 → 轮数/总时限/轮级超时三闸门。
 * 场景差异全部参数化，业务协议（prompt 组装、身份上下文、出参解析）留在各场景壳内。
 *
 * 语义对齐表（合并自三份历史实现，重构前行为）：
 * - Boss（原 runAgentLoop）：流式 delta 实时回调、done 事件带全轮 usage 累加、
 *   轮数耗尽不 throw 改发 error 事件（现为 ToolLoopMaxTurnsError，壳层转事件）、90s 硬总超时
 * - KF/mall（原各自 service 内联循环）：非流式、SalesLlmResponse JSON 契约、
 *   最终输出非 JSON 自纠重试一次（不带工具、temperature 0）、deadline 轮首检查
 * - 三方共性：args 非法 JSON 喂原串（注册表 zod 自纠）、工具顺序执行、reasoning_content
 *   回填 assistant(tool_calls)（DeepSeek thinking 硬要求，缺失 400）
 */

/** 轮数耗尽：调用方按场景处置（Boss 转前端 error 事件；KF/mall throw 回退降级链） */
export class ToolLoopMaxTurnsError extends Error {
  constructor(message = '工具循环轮数达上限，未产出最终回复') {
    super(message);
    this.name = 'ToolLoopMaxTurnsError';
  }
}

/** 预算 clamp（AgentProfile.loopParams 收敛产物；场景壳负责 CAP 只紧不松） */
export interface ToolLoopClamp {
  maxTurns: number;
  /** 总墙钟预算：轮首检查 + 硬超时信号（单轮流卡死也能中断） */
  totalBudgetMs: number;
  /** 单轮 LLM 调用超时；缺省不限（跟随总预算） */
  turnTimeoutMs?: number;
}

/** JSON 出参契约：传入则最终文本走 parse + 自纠重试一次；缺省 = 裸文本 */
export interface ToolLoopOutput<T> {
  parse: (text: string) => T;
  /** 自纠指令（append 为 user 消息；重试调用不带工具、temperature 0） */
  retryInstruction: string;
}

/** 事件回调（BossAgentChatEvent 的子集，可直接透传 SSE；error 恒以 throw 表达，不发事件） */
export type ToolLoopEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool_start'; name: string; label: string }
  | { type: 'tool_end'; name: string; ok: boolean; ms: number }
  | {
      type: 'done';
      usage: { inputTokens: number | null; outputTokens: number | null } | null;
    };

export interface ToolLoopParams<T> {
  llmClient: LlmClientService;
  apiUrl: string;
  apiKey: string;
  model: string;
  thinkingParam?: LlmThinkingParam;
  temperature?: number;
  maxTokens?: number;
  /** 完整初始消息（含 system 首条），调用方组装（历史截断等场景协议留壳内） */
  messages: Array<Record<string, unknown>>;
  toolSpecs: LlmToolSpec[];
  executeTool: (
    name: string,
    rawArgs: unknown,
  ) => Promise<{ ok: boolean; content: string; result?: Record<string, unknown> }>;
  /** 工具名 → 中文短名（tool_start 事件徽章展示；缺省回落工具名） */
  toolLabels?: Record<string, string>;
  clamp: ToolLoopClamp;
  output?: ToolLoopOutput<T>;
  /** 流式开关：传了走 chatWithToolsStream（text delta 实时 onEvent）；缺省非流式 */
  streaming?: boolean;
  onEvent?: (event: ToolLoopEvent) => void;
  /** 外部中断（SSE 连接关闭） */
  signal?: AbortSignal;
  /** 门面单步埋点元数据（sceneKey 必填/llmConfigId；自纠重试自动附 props.sub='json_retry'） */
  trace?: LlmCallTrace;
  /** 轮级埋点出口（callType=AGENT_LOOP 轮级行 + 终态收口；与门面单步行并存） */
  traceSink?: (draft: LlmCallLogDraft) => void;
}

export interface ToolLoopResult<T = unknown> {
  /** 最终文本（parsed 成功前的原始文本 / 裸文本模式全文） */
  content: string;
  /** output 传入时的解析产物 */
  parsed?: T;
  toolTrace: string[];
  toolCalls: Array<{ name: string; result: Record<string, unknown> }>;
  /** 全轮 usage 累加（流式通道可得；非流式门面不返回 usage，恒 null） */
  usage: { inputTokens: number | null; outputTokens: number | null };
}

export async function runToolLoop<T = unknown>(
  opts: ToolLoopParams<T>,
): Promise<ToolLoopResult<T>> {
  const { llmClient, clamp } = opts;
  const turnTimeoutMs = clamp.turnTimeoutMs;

  const deadline = Date.now() + clamp.totalBudgetMs;
  // 总预算硬信号（单轮流卡死也能中断）与外部中断合并
  const totalTimer = AbortSignal.timeout(clamp.totalBudgetMs);
  const signals: AbortSignal[] = [totalTimer];
  if (opts.signal) signals.push(opts.signal);
  const loopSignal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);

  const messages = [...opts.messages];
  const toolTrace: string[] = [];
  const toolCalls: Array<{ name: string; result: Record<string, unknown> }> = [];
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;

  // 轮级埋点：全轮共享 traceId（缺省自生成）；轮级 SUCCESS 行 + 终态收口（llm-observability-plan）
  const traceId = opts.trace?.traceId ?? randomUUID();
  let turn = 0;
  let turnStartedAt = Date.now();
  let promptChars = 0;
  type TurnDraft = Omit<LlmCallLogDraft, 'model' | 'traceId'>;
  const recordTurn: ((draft: TurnDraft) => void) | undefined = opts.traceSink
    ? (draft) =>
        opts.traceSink?.({
          ...draft,
          model: opts.model,
          traceId,
          temperature: draft.temperature ?? opts.temperature ?? 0.5,
          maxTokens: draft.maxTokens ?? opts.maxTokens ?? 4096,
          ...(opts.trace ?? {}),
        })
    : undefined;

  try {
    for (turn = 0; turn < clamp.maxTurns; turn++) {
      turnStartedAt = Date.now();
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('工具循环总时限耗尽');
      promptChars = JSON.stringify(messages).length;
      // 轮级超时：非流式传门面内部超时；流式叠加超时信号
      const turnSignal =
        turnTimeoutMs && opts.streaming
          ? AbortSignal.any([loopSignal, AbortSignal.timeout(turnTimeoutMs)])
          : loopSignal;
      const stepTimeoutMs = turnTimeoutMs ? Math.min(remaining, turnTimeoutMs) : remaining;

      const assistant: LoopStepAssistant = opts.streaming
        ? await streamStep(opts, messages, turnSignal)
        : await llmClient.chatWithTools({
            messages,
            tools: opts.toolSpecs,
            model: opts.model,
            temperature: opts.temperature ?? 0.7,
            maxTokens: opts.maxTokens ?? 1024,
            timeoutMs: stepTimeoutMs,
            apiUrl: opts.apiUrl,
            apiKey: opts.apiKey,
            thinkingParam: opts.thinkingParam,
            trace: opts.trace,
          });
      if (assistant.usage) {
        // 累加而非覆盖（流式门面每轮返回该轮 usage）
        inputTokens = (inputTokens ?? 0) + (assistant.usage.inputTokens ?? 0);
        outputTokens = (outputTokens ?? 0) + (assistant.usage.outputTokens ?? 0);
      }
      recordTurn?.({
        callType: 'AGENT_LOOP',
        status: 'SUCCESS',
        turns: turn + 1,
        inputTokens: assistant.usage?.inputTokens ?? null,
        outputTokens: assistant.usage?.outputTokens ?? null,
        promptChars,
        completionChars:
          (assistant.content?.length ?? 0) +
          assistant.toolCalls.reduce((n, c) => n + (c.arguments?.length ?? 0), 0),
        latencyMs: Date.now() - turnStartedAt,
      });

      // 无工具调用 → 最终输出
      if (assistant.toolCalls.length === 0) {
        const content = assistant.content;
        if (!content) throw new Error('工具循环最终输出为空');
        if (opts.output) {
          try {
            const parsed = opts.output.parse(content);
            return { content, parsed, toolTrace, toolCalls, usage: { inputTokens, outputTokens } };
          } catch {
            return {
              ...(await retryParseWithInstruction<T>(opts, messages, {
                content,
                reasoningContent: assistant.reasoningContent,
                deadline,
                stepTimeoutMs,
              })),
              toolTrace,
              toolCalls,
              usage: { inputTokens, outputTokens },
            };
          }
        }
        opts.onEvent?.({ type: 'done', usage: { inputTokens, outputTokens } });
        return { content, toolTrace, toolCalls, usage: { inputTokens, outputTokens } };
      }

      // 工具轮：回填 assistant(tool_calls，reasoning_content 必须原样带回) → 顺序执行 → 回填 tool 消息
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
        opts.onEvent?.({
          type: 'tool_start',
          name: call.name,
          label: opts.toolLabels?.[call.name] ?? call.name,
        });
        const startedAt = Date.now();
        const result = await opts.executeTool(call.name, args);
        opts.onEvent?.({
          type: 'tool_end',
          name: call.name,
          ok: result.ok,
          ms: Date.now() - startedAt,
        });
        messages.push({ role: 'tool', tool_call_id: call.id, content: result.content });
        if (result.result !== undefined) {
          toolCalls.push({ name: call.name, result: result.result });
        }
      }
    }

    throw new ToolLoopMaxTurnsError();
  } catch (e) {
    const status: 'ABORTED' | 'TIMEOUT' | 'ERROR' = opts.signal?.aborted
      ? 'ABORTED'
      : (e as Error)?.name === 'AbortError'
        ? 'TIMEOUT'
        : 'ERROR';
    recordTurn?.({
      callType: 'AGENT_LOOP',
      status,
      turns: turn + 1,
      promptChars,
      latencyMs: Date.now() - turnStartedAt,
      errorClass: status === 'TIMEOUT' ? 'timeout' : status === 'ABORTED' ? 'abort' : 'unknown',
      errorMsg: (e as Error)?.message?.slice(0, 200),
    });
    throw e;
  }
}

/** 裸文本模式单轮流式步：text delta 实时 onEvent，流结束取完整拼装结果 */
async function streamStep<T>(
  opts: ToolLoopParams<T>,
  messages: Array<Record<string, unknown>>,
  signal: AbortSignal,
): Promise<LoopStepAssistant> {
  const stream = opts.llmClient.chatWithToolsStream({
    messages,
    tools: opts.toolSpecs,
    model: opts.model,
    temperature: opts.temperature ?? 0.7,
    maxTokens: opts.maxTokens ?? 1024,
    apiUrl: opts.apiUrl,
    apiKey: opts.apiKey,
    thinkingParam: opts.thinkingParam,
    signal,
    trace: opts.trace,
  });
  let final: LoopStepAssistant | undefined;
  for await (const event of stream) {
    if (event.type === 'text_delta') {
      opts.onEvent?.({ type: 'delta', text: event.delta });
    } else {
      final = event.result;
    }
  }
  return final!;
}

/** 内核单步的公共消费面（非流式 LlmAssistantMessage 结构兼容；流式 LlmToolStreamResult 多带 usage） */
interface LoopStepAssistant {
  content: string | null;
  toolCalls: Array<{ id: string; name: string; arguments: string }>;
  reasoningContent: string | null;
  usage?: { inputTokens: number | null; outputTokens: number | null };
}

interface RetryParseInput {
  content: string;
  reasoningContent: string | null;
  deadline: number;
  stepTimeoutMs: number;
}

/**
 * JSON 契约自纠重试（KF/mall 协议段）：原话术 + 纠正指令入栈、不带工具、temperature 0。
 * 仅重试一次，仍失败 throw 由调用方降级链接管。
 */
async function retryParseWithInstruction<T>(
  opts: ToolLoopParams<T>,
  messages: Array<Record<string, unknown>>,
  input: RetryParseInput,
): Promise<{ content: string; parsed: T }> {
  const remaining = input.deadline - Date.now();
  if (remaining <= 0) throw new Error('工具循环总时限耗尽');
  messages.push({
    role: 'assistant',
    content: input.content,
    ...(input.reasoningContent ? { reasoning_content: input.reasoningContent } : {}),
  });
  messages.push({ role: 'user', content: opts.output!.retryInstruction });
  const retried = await opts.llmClient.chatWithTools({
    messages,
    tools: [],
    model: opts.model,
    temperature: 0, // 纠正任务去随机性，提高 JSON 服从率
    maxTokens: opts.maxTokens ?? 1024,
    timeoutMs: input.stepTimeoutMs,
    apiUrl: opts.apiUrl,
    apiKey: opts.apiKey,
    thinkingParam: opts.thinkingParam,
    trace: {
      ...opts.trace,
      props: { ...opts.trace?.props, sub: 'json_retry' },
    },
  });
  if (!retried.content) throw new Error('自纠重试输出为空');
  return { content: retried.content, parsed: opts.output!.parse(retried.content) };
}
