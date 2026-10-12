import { randomUUID } from 'node:crypto';
import type { BossAgentChatEvent } from '@wesale/shared';
import type { LlmTraceMeta } from '../../../shared/services/llm-client.service';
import type { LlmCallLogDraft } from '../../llm-trace/llm-trace.service';
import type { ToolFunctionSpec } from './tool-registry.service';

export interface AgentLoopMessage {
  role: string;
  content: string | null;
  /** role='tool' 消息的对应 tool_call id（OpenAI tools 协议） */
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

export interface AgentLoopOptions {
  apiUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  toolSpecs: ToolFunctionSpec[];
  /** 注册表执行入口（由 BossAgentService 注入，含审计） */
  executeTool: (name: string, rawArgs: unknown) => Promise<{ ok: boolean; content: string }>;
  /** 工具名 → 中文短名（前端徽章展示；缺省回落工具名） */
  toolLabels?: Record<string, string>;
  maxTurns?: number;
  /** 整轮墙钟超时 */
  timeoutMs?: number;
  /** 外部中断（SSE 连接关闭）；内部超时 signal 与其合并 */
  signal?: AbortSignal;
  temperature?: number;
  maxTokens?: number;
  onEvent: (event: BossAgentChatEvent) => void;
  /** 用量埋点：场景元数据（sceneKey/refType/refId/llmConfigId）；traceId 缺省时本函数生成一个全轮共享 */
  trace?: LlmTraceMeta;
  /** 落库出口（纯函数不经 DI，由 BossAgentService 注入 LlmTraceService.record） */
  traceSink?: (draft: LlmCallLogDraft) => void;
}

export interface AgentLoopResult {
  inputTokens: number | null;
  outputTokens: number | null;
  aborted: boolean;
}

/**
 * 自研 agent loop（OpenAI tools 协议，流式）：
 * 每轮流式请求 → text delta 实时转发 / tool_calls 增量拼装 → 执行工具并回填
 * → 循环直到模型不再调工具、轮数达上限或超时。
 * 未来可整体替换为第三方运行时（工具注册表与事件契约不变）。
 */
export async function runAgentLoop(opts: AgentLoopOptions): Promise<AgentLoopResult> {
  const maxTurns = opts.maxTurns ?? 6;
  const timeoutMs = opts.timeoutMs ?? 90_000;

  // 内部超时与外部中断（SSE close）合并
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  opts.signal?.addEventListener('abort', onExternalAbort, { once: true });

  const messages: AgentLoopMessage[] = [
    { role: 'system', content: opts.systemPrompt },
    ...opts.history.map((m) => ({ role: m.role, content: m.content })),
  ];

  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let aborted = false;

  // 用量埋点：全轮共享一个 traceId（缺省自生成）；轮级 SUCCESS 行 + 终态行收口（llm-observability-plan）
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
    for (turn = 0; turn < maxTurns; turn++) {
      turnStartedAt = Date.now();
      promptChars = JSON.stringify(messages).length;
      const assistant = await streamOnce(opts, messages, controller.signal, (event) => {
        if (event.usage) {
          // 累加而非覆盖（修复：多轮时 done 事件的 usage 现在是全轮总和）
          inputTokens = (inputTokens ?? 0) + (event.usage.inputTokens ?? 0);
          outputTokens = (outputTokens ?? 0) + (event.usage.outputTokens ?? 0);
        }
      });

      recordTurn?.({
        callType: 'AGENT_LOOP',
        status: 'SUCCESS',
        turns: turn + 1,
        inputTokens: assistant.usage?.inputTokens ?? null,
        outputTokens: assistant.usage?.outputTokens ?? null,
        promptChars,
        completionChars:
          (assistant.content?.length ?? 0) +
          assistant.tool_calls.reduce((n, c) => n + (c.function.arguments?.length ?? 0), 0),
        latencyMs: Date.now() - turnStartedAt,
      });

      // 无工具调用 → 最终回答已完成
      if (!assistant.tool_calls?.length) {
        opts.onEvent({ type: 'done', usage: { inputTokens, outputTokens } });
        return { inputTokens, outputTokens, aborted };
      }

      // 回填 assistant(tool_calls) + 逐个执行 tool 消息（顺序执行，审计可读）
      messages.push({
        role: 'assistant',
        content: assistant.content,
        tool_calls: assistant.tool_calls,
      });
      for (const call of assistant.tool_calls) {
        let rawArgs: unknown = {};
        try {
          rawArgs = call.function.arguments ? JSON.parse(call.function.arguments) : {};
        } catch {
          rawArgs = { __raw: call.function.arguments };
        }
        opts.onEvent({
          type: 'tool_start',
          name: call.function.name,
          label: opts.toolLabels?.[call.function.name] ?? call.function.name,
        });
        const startedAt = Date.now();
        const result = await opts.executeTool(call.function.name, rawArgs);
        opts.onEvent({
          type: 'tool_end',
          name: call.function.name,
          ok: result.ok,
          ms: Date.now() - startedAt,
        });
        messages.push({ role: 'tool', content: result.content, tool_call_id: call.id });
      }
    }

    // 轮数耗尽仍未收敛
    opts.onEvent({ type: 'error', message: '本次分析轮数达上限，请缩小问题范围后重试' });
    return { inputTokens, outputTokens, aborted: false };
  } catch (e) {
    const status: 'ABORTED' | 'TIMEOUT' | 'ERROR' = opts.signal?.aborted
      ? 'ABORTED'
      : controller.signal.aborted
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
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onExternalAbort);
    aborted = controller.signal.aborted;
    // 外部中断（用户关连接）不算错误，静默结束；内部超时也到此收口
    void aborted;
  }
}

interface StreamOnceOutcome {
  content: string | null;
  tool_calls: NonNullable<AgentLoopMessage['tool_calls']>;
  usage?: { inputTokens: number | null; outputTokens: number | null };
}

/** 单轮流式请求：text delta 实时回调、tool_calls 分片按 index 拼装 */
async function streamOnce(
  opts: AgentLoopOptions,
  messages: AgentLoopMessage[],
  signal: AbortSignal,
  onUsage: (e: { usage?: { inputTokens: number | null; outputTokens: number | null } }) => void,
): Promise<StreamOnceOutcome> {
  const response = await fetch(`${opts.apiUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${opts.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: opts.model,
      messages,
      tools: opts.toolSpecs.length ? opts.toolSpecs : undefined,
      tool_choice: opts.toolSpecs.length ? 'auto' : undefined,
      stream: true,
      stream_options: { include_usage: true },
      temperature: opts.temperature ?? 0.5,
      max_tokens: opts.maxTokens ?? 4096,
    }),
    signal,
  });

  if (!response.ok || !response.body) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`LLM API error: ${response.status} ${errorText.slice(0, 300)}`);
  }

  let content: string | null = null;
  const toolCalls: NonNullable<AgentLoopMessage['tool_calls']> = [];
  let usage: StreamOnceOutcome['usage'];

  // 行缓冲解析 SSE（data: {...} / data: [DONE]）
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (payload === '[DONE]') continue;
      let chunk: any;
      try {
        chunk = JSON.parse(payload);
      } catch {
        continue;
      }
      if (chunk.usage) {
        usage = {
          inputTokens: chunk.usage.prompt_tokens ?? null,
          outputTokens: chunk.usage.completion_tokens ?? null,
        };
        onUsage({ usage });
      }
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) continue;
      if (typeof delta.content === 'string' && delta.content) {
        content = (content ?? '') + delta.content;
        opts.onEvent({ type: 'delta', text: delta.content });
      }
      for (const tc of delta.tool_calls ?? []) {
        const idx: number = tc.index ?? 0;
        if (!toolCalls[idx]) {
          toolCalls[idx] = {
            id: tc.id ?? `call_${idx}`,
            type: 'function',
            function: { name: '', arguments: '' },
          };
        }
        if (tc.id) toolCalls[idx].id = tc.id;
        if (tc.function?.name) toolCalls[idx].function.name += tc.function.name;
        if (tc.function?.arguments) toolCalls[idx].function.arguments += tc.function.arguments;
      }
    }
  }

  return { content, tool_calls: toolCalls.filter(Boolean), usage };
}
