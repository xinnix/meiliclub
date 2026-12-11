import { Injectable, Optional } from '@nestjs/common';
import { SettingsService } from '../../modules/settings/settings.service';
import { LlmTraceService } from '../../modules/llm-trace/llm-trace.service';
import type { LlmCallLogDraft } from '../../modules/llm-trace/llm-trace.service';
import { extractJsonPayload } from './llm-json';

/** 埋点元数据：调用点标注业务引用（docs/dev/llm-observability-plan）。
 *  llmConfigId 由 AgentResolver 解析产物填入（调用方透传 resolved.llmConfigId）；
 *  degradedFrom 存在即视为「降级成功」（status=DEGRADED），来源记入 props.degradedFrom。
 *  sceneKey 在 context 级可缺省（如 mall/kf 的 base trace），进 LlmClientService 前必须补齐
 *  ——见 LlmCallTrace（用量看板「未归因」桶只允许历史遗留存在，不允许新增）。 */
export interface LlmTraceMeta {
  sceneKey?: string;
  refType?: string;
  refId?: string;
  traceId?: string;
  llmConfigId?: string;
  degradedFrom?: string;
  props?: Record<string, unknown>;
}

/** 进 LlmClientService 的 trace 必须带场景归因（编译期强制：新增调用点漏传 sceneKey 直接类型报错） */
export type LlmCallTrace = LlmTraceMeta & { sceneKey: string };

/** 入参字符数（JSON 序列化口径；content 可能为数组/对象，统一 stringify 估算） */
function jsonChars(v: unknown): number {
  try {
    return JSON.stringify(v)?.length ?? 0;
  } catch {
    return 0;
  }
}

/** Ollama 本地端点嗅探（dev 本地模型接入；兼容层行为差异见下方两个适配函数） */
function isOllamaEndpoint(apiUrl: string): boolean {
  return /localhost:11434|127\.0\.0\.1:11434/.test(apiUrl);
}

/**
 * thinking 参数按端点适配：Ollama 本地端点（11434）的 OpenAI 兼容层不识别
 * DeepSeek 式 thinking 字段且 qwen 系思考模型默认开思考——思考会吃满 max_tokens
 * 致 content 为空（2026-11-11 实测 80s 超限），映射为原生 think 布尔开关。
 */
function buildThinkingFields(
  apiUrl: string,
  thinkingParam: LlmThinkingParam,
): Record<string, unknown> {
  if (!thinkingParam) return {};
  if (isOllamaEndpoint(apiUrl)) {
    return { think: thinkingParam.type === 'enabled' };
  }
  return { thinking: thinkingParam };
}

/**
 * Ollama 端点禁思考硬开关：兼容层（0.40.16 实测）不透传原生 think 参数、
 * 不识别 reasoning_effort——唯一生效的是 qwen 官方 assistant prefill：messages
 * 尾部预填空 <think> 块即跳过思考（实测 0 reasoning、49 tokens vs 失控 1924）。
 * thinkingParam=null（跟随模型默认）在本地思考模型上等同思考失控，按禁思考处理；
 * enabled 不注入（本就要思考）。尾部是 tool 回填/assistant(tool_calls) 的工具轮不注入
 * （连续 assistant 消息非法）。直接原地修改传入数组（调用方传 body 构造专用的副本）。
 */
function applyOllamaThinkPrefill(
  apiUrl: string,
  messages: unknown[],
  thinkingParam: LlmThinkingParam,
): void {
  if (thinkingParam?.type === 'enabled') return;
  if (!isOllamaEndpoint(apiUrl)) return;
  const last = messages[messages.length - 1] as { role?: unknown } | undefined;
  if (last && last.role !== 'user' && last.role !== 'system') return;
  messages.push({ role: 'assistant', content: '<think>\n\n</think>\n\n' });
}

/** 错误分类（errorClass 值域见 LlmCallLog 注释）；timedOut = 本端主动超时中断 */
function classifyError(e: unknown, timedOut: boolean): { errorClass: string; errorMsg: string } {
  const msg = (e as Error)?.message ?? String(e);
  if (timedOut) return { errorClass: 'timeout', errorMsg: msg };
  const m = /(LLM|ASR) API error: (\d{3})/.exec(msg);
  if (m) return { errorClass: Number(m[1]) < 500 ? 'http_4xx' : 'http_5xx', errorMsg: msg };
  if (msg.includes('空内容')) return { errorClass: 'empty_content', errorMsg: msg };
  if ((e as Error)?.name === 'AbortError') return { errorClass: 'abort', errorMsg: msg };
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|socket hang up/i.test(msg)) {
    return { errorClass: 'network', errorMsg: msg };
  }
  return { errorClass: 'unknown', errorMsg: msg };
}

/**
 * input_audio.data 的 Data URI 前缀 mime（按容器格式）。qwen 系 ASR 的 data 字段只收
 * 音频 URL 或 Base64 Data URI（官方文档「URL or Base64 Data URI」；裸 base64 会被当
 * URL 解析报 400「The provided URL does not appear to be valid」，2026-12-09 实测）。
 * amr：企微客服语音原生容器（8k AMR-NB）；mime 不敏感（audio/amr 与 octet-stream
 * fallback 均实测 200，2026-12-11，qwen3-asr-flash 经 compatible-mode），靠 format 字段识别。
 */
const AUDIO_MIME_BY_FORMAT: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  aac: 'audio/aac',
  m4a: 'audio/mp4',
  amr: 'audio/amr',
};

export interface LlmChatParams {
  systemPrompt: string;
  userContent: string;
  /** AgentProfile.llmModel 覆盖；缺省用全局 LLM_MODEL ?? 'deepseek-chat' */
  model?: string;
  /** AgentProfile.llmTemperature 覆盖 */
  temperature?: number;
  /** 场景连接覆盖（AgentResolver 解析 LlmConfig 后注入）；缺省用全局平台参数 */
  apiUrl?: string;
  apiKey?: string;
  maxTokens?: number;
  timeoutMs?: number;
  /** DeepSeek thinking 参数透传；null/省略 = 不发（跟随模型默认） */
  thinkingParam?: LlmThinkingParam;
  /** 用量埋点元数据（docs/dev/llm-observability-plan）；缺省不埋点 */
  trace?: LlmCallTrace;
}

/** DeepSeek thinking 参数（AgentResolver 解析的 thinkingParam 原样透传） */
export type LlmThinkingParam = { type: 'enabled' | 'disabled' } | null;

/** 多模态消息内容块（OpenAI 兼容格式；chatVisionJson 消费） */
export type LlmContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export type LlmMessageContent = string | LlmContentPart[];

export interface LlmChatJsonParams {
  /** 完整消息数组（含 system 首条），由调用方组装（如 KF 的 buildChatMessages 产物） */
  messages: Array<{ role: string; content: LlmMessageContent }>;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  apiUrl?: string;
  apiKey?: string;
  /** null/省略 = 不发 thinking 字段（跟随模型默认） */
  thinkingParam?: LlmThinkingParam;
  trace?: LlmCallTrace;
}

/** 多模态 JSON 调用入参（chatVisionJson）：连接/模型/预算由调用方显式给（通常来自 AgentResolver 的场景配置） */
export interface LlmChatVisionJsonParams {
  messages: Array<{ role: string; content: LlmMessageContent }>;
  model: string;
  apiUrl: string;
  apiKey: string;
  /** 缺省带 response_format json_object；模型不支持时置 false */
  responseFormat?: boolean;
  temperature?: number;
  maxTokens: number;
  timeoutMs: number;
  trace?: LlmCallTrace;
}

/** 语音转写入参（OpenAI 兼容 input_audio；连接/模型由调用方给，未配置时调用方降级） */
export interface LlmTranscribeParams {
  /** 音频 base64（裸编码，不带前缀；发送时包成 Data URI——qwen 系 ASR 的 data 字段只收 URL 或 Base64 Data URI，裸 base64 会被当 URL 解析报 400） */
  audioBase64: string;
  /** 音频容器格式：mp3/aac/wav/m4a 等（input_audio 支持集） */
  format: string;
  apiUrl: string;
  apiKey: string;
  /** 缺省 qwen3-asr-flash */
  model?: string;
  timeoutMs?: number;
  trace?: LlmCallTrace;
}

export interface LlmChatStreamParams {
  systemPrompt: string;
  userContent: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  apiUrl?: string;
  apiKey?: string;
  /** null/省略 = 不发 thinking 字段（跟随模型默认） */
  thinkingParam?: LlmThinkingParam;
  /** 外部中断（如 SSE 客户端断开）；本方法不设内部超时，跟随调用方 signal */
  signal?: AbortSignal;
  trace?: LlmCallTrace;
}

/** OpenAI tools 协议规格（z.toJSONSchema 派生，注册表 toToolSpecs 产物） */
export interface LlmToolSpec {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

/** 非流式 assistant 响应：content 与 toolCalls 互斥或并存视模型而定，由调用方分支 */
export interface LlmAssistantMessage {
  content: string | null;
  toolCalls: Array<{ id: string; name: string; arguments: string }>;
  finishReason: string | null;
  /** DeepSeek thinking 模型的思维链；tools 循环回填 assistant(tool_calls) 时必须原样带回，否则 400 */
  reasoningContent: string | null;
}

/** /chat/completions 响应中 tool_calls 的 wire 形状（仅取消费方所需字段） */
interface LlmWireToolCall {
  id?: string;
  function?: { name?: string; arguments?: string };
}

export interface LlmChatWithToolsParams {
  /** 完整消息数组（含 system 首条；允许 assistant(tool_calls)/tool 回填消息形状） */
  messages: Array<Record<string, unknown>>;
  tools: LlmToolSpec[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  apiUrl?: string;
  apiKey?: string;
  /** null/省略 = 不发 thinking 字段（跟随模型默认） */
  thinkingParam?: LlmThinkingParam;
  trace?: LlmCallTrace;
}

/** 流式 tools 调用的结果（流结束时刻的完整拼装产物） */
export interface LlmToolStreamResult {
  content: string | null;
  toolCalls: Array<{ id: string; name: string; arguments: string }>;
  /** DeepSeek thinking 思维链（流式 reasoning_content 增量拼装；工具轮回填 assistant 消息时必须原样带回） */
  reasoningContent: string | null;
  usage: { inputTokens: number | null; outputTokens: number | null };
}

/** 流式 tools 调用的事件流：文本增量实时产出，流结束产出一次完整 result */
export type LlmToolStreamEvent =
  | { type: 'text_delta'; delta: string }
  | { type: 'result'; result: LlmToolStreamResult };

export interface LlmChatWithToolsStreamParams {
  /** 完整消息数组（含 system 首条；允许 assistant(tool_calls)/tool 回填消息形状） */
  messages: Array<Record<string, unknown>>;
  tools: LlmToolSpec[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  apiUrl?: string;
  apiKey?: string;
  /** null/省略 = 不发 thinking 字段（跟随模型默认） */
  thinkingParam?: LlmThinkingParam;
  /** 外部中断（如 SSE 客户端断开）；本方法不设内部超时，轮级/总时限由调用方管理 */
  signal?: AbortSignal;
  trace?: LlmCallTrace;
}

/**
 * 共享 LLM 调用客户端（OpenAI 兼容 /chat/completions；chat/chatJson 非流式，chatStream 流式）。
 * 连接参数显式传入优先（默认接入由 AgentResolver 解析「对话默认接入」后传入）；
 * 未传参数才回退历史兜底键（LLM_API_URL / LLM_API_KEY / LLM_MODEL，deprecated）；
 * 场景差异（人设/模型/温度）由 AgentResolver 解析 AgentProfile 后经参数传入。
 * 调用失败 throw，由调用方决定降级策略。
 * 埋点铁律（llm-observability-plan §4）：记录失败/埋点缺失绝不改变返回值与异常行为，
 * params.trace 缺省（如单测直接 new）时不埋点。
 */
@Injectable()
export class LlmClientService {
  constructor(
    private readonly settings: SettingsService,
    /** @Optional：app 内由全局 LlmTraceModule 提供；单测直 new 时缺省，埋点静默跳过 */
    @Optional() private readonly trace?: LlmTraceService,
  ) {}

  isConfigured(params: Pick<LlmChatParams, 'apiUrl' | 'apiKey'> = {}): boolean {
    return Boolean(
      (params.apiUrl ?? this.settings.get('LLM_API_URL')) &&
      (params.apiKey ?? this.settings.get('LLM_API_KEY')),
    );
  }

  async chat(params: LlmChatParams): Promise<string> {
    return this.complete({
      model: params.model,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
      timeoutMs: params.timeoutMs,
      apiUrl: params.apiUrl,
      apiKey: params.apiKey,
      thinkingParam: params.thinkingParam,
      trace: params.trace,
      callType: 'CHAT',
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userContent },
      ],
    });
  }

  /**
   * JSON mode 单次调用：固定 response_format json_object + 可选 thinking 透传。
   * 与 chat() 同为非流式，一次调用一次超时（不重试），失败 throw 由调用方降级。
   * 返回经 extractJsonPayload 兜底清洗：json_object 只是尽力保证，模型偶发夹带
   * 围栏/前后说明文字（2026-10-15/10-21 两次实测），此处剥杂后返回；
   * 清洗不出的异常形态（空白/截断）原样返回，调用方 JSON.parse 仍报原始错误。
   */
  async chatJson(params: LlmChatJsonParams): Promise<string> {
    const content = await this.complete({
      model: params.model,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
      timeoutMs: params.timeoutMs,
      apiUrl: params.apiUrl,
      apiKey: params.apiKey,
      thinkingParam: params.thinkingParam,
      trace: params.trace,
      callType: 'CHAT_JSON',
      messages: params.messages,
      responseFormat: { type: 'json_object' },
    });
    return extractJsonPayload(content);
  }

  /**
   * 多模态 JSON 单次调用（VLM 管线：测肤照片 / 仪器报告等）。
   * 与 chatJson 的差异：消息 content 允许内容块数组（含 base64 图片）；response_format 可关
   * （部分视觉模型/中转不支持 json_object，置 false 时靠 prompt 约定）；
   * maxTokens / timeoutMs 必须显式传——默认的 1024 / 15s 对图片远远不够。
   */
  async chatVisionJson(params: LlmChatVisionJsonParams): Promise<string> {
    const content = await this.complete({
      model: params.model,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
      timeoutMs: params.timeoutMs,
      apiUrl: params.apiUrl,
      apiKey: params.apiKey,
      trace: params.trace,
      callType: 'CHAT_JSON',
      messages: params.messages,
      responseFormat: params.responseFormat === false ? undefined : { type: 'json_object' },
    });
    return extractJsonPayload(content);
  }

  /**
   * 语音转写单次调用（OpenAI 兼容 input_audio；小芬「按住说话」的语音转文字）。
   * 独立于 chat* 系列：ASR 无 temperature/max_tokens 语义，连接/模型由调用方显式给
   * （平台参数「语音识别接入」绑定 LLM 接入，历史 ASR_API_URL/ASR_API_KEY 回退，未配置时调用方降级），
   * 出参取 choices[0].message.content 文本。埋点铁律同上：trace 缺省不埋点；失败 throw 由调用方降级。
   */
  async transcribeAudio(params: LlmTranscribeParams): Promise<string> {
    const model = params.model || 'qwen3-asr-flash';
    const startedAt = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), params.timeoutMs ?? 15_000);
    const metrics = {
      callType: 'ASR' as const,
      model,
      promptChars: params.audioBase64.length,
    };

    try {
      const response = await fetch(`${params.apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'input_audio',
                  input_audio: {
                    data: `data:${AUDIO_MIME_BY_FORMAT[params.format] ?? 'audio/octet-stream'};base64,${params.audioBase64}`,
                    format: params.format,
                  },
                },
              ],
            },
          ],
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`ASR API error: ${response.status} ${errorText}`);
      }

      const data = await response.json();
      const content = data.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) {
        throw new Error('ASR 返回空内容');
      }
      this.recordTrace(params.trace, {
        ...metrics,
        status: 'SUCCESS',
        inputTokens: data.usage?.prompt_tokens ?? null,
        outputTokens: data.usage?.completion_tokens ?? null,
        completionChars: content.length,
        latencyMs: Date.now() - startedAt,
      });
      return content.trim();
    } catch (e) {
      this.recordTrace(params.trace, {
        ...metrics,
        status: controller.signal.aborted ? 'TIMEOUT' : 'ERROR',
        latencyMs: Date.now() - startedAt,
        ...classifyError(e, controller.signal.aborted),
      });
      throw e;
    } finally {
      clearTimeout(timeout);
    }
  }
  async chatWithTools(params: LlmChatWithToolsParams): Promise<LlmAssistantMessage> {
    const { apiUrl, apiKey } = this.resolveConnection(params.apiUrl, params.apiKey);
    const model = params.model || this.settings.get('LLM_MODEL') || 'deepseek-chat';
    const messages = [...params.messages];
    applyOllamaThinkPrefill(apiUrl, messages, params.thinkingParam);
    const startedAt = Date.now();

    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      params.timeoutMs ?? this.defaultTimeoutMs(apiUrl),
    );

    const metrics = {
      callType: 'CHAT_WITH_TOOLS' as const,
      model,
      promptChars: jsonChars(params.messages),
      temperature: params.temperature ?? 0.7,
      maxTokens: params.maxTokens ?? 1024,
      thinkingEnabled: params.thinkingParam ? params.thinkingParam.type === 'enabled' : null,
    };

    try {
      const response = await fetch(`${apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages,
          tools: params.tools,
          tool_choice: 'auto',
          ...buildThinkingFields(apiUrl, params.thinkingParam),
          temperature: params.temperature ?? 0.7,
          max_tokens: params.maxTokens ?? 1024,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`LLM API error: ${response.status} ${errorText}`);
      }

      const data = await response.json();
      const message = data.choices?.[0]?.message;
      const rawCalls: LlmWireToolCall[] = message?.tool_calls ?? [];
      const result: LlmAssistantMessage = {
        content: message?.content ?? null,
        toolCalls: rawCalls.map((c) => ({
          id: c.id ?? '',
          name: c.function?.name ?? '',
          arguments: c.function?.arguments ?? '',
        })),
        finishReason: data.choices?.[0]?.finish_reason ?? null,
        reasoningContent: message?.reasoning_content ?? null,
      };
      this.recordTrace(params.trace, {
        ...metrics,
        status: 'SUCCESS',
        inputTokens: data.usage?.prompt_tokens ?? null,
        outputTokens: data.usage?.completion_tokens ?? null,
        completionChars:
          (result.content?.length ?? 0) +
          rawCalls.reduce((n, c) => n + (c.function?.arguments?.length ?? 0), 0),
        latencyMs: Date.now() - startedAt,
      });
      return result;
    } catch (e) {
      this.recordTrace(params.trace, {
        ...metrics,
        status: controller.signal.aborted ? 'TIMEOUT' : 'ERROR',
        latencyMs: Date.now() - startedAt,
        ...classifyError(e, controller.signal.aborted),
      });
      throw e;
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * 流式 tools 调用（OpenAI tools 协议）：text delta 实时 yield、tool_calls/reasoning_content
   * 增量拼装，流结束 yield 一次完整 result（含 usage）。供 agent 工具循环的流式通道。
   * 不设内部超时——轮级/总时限由调用方管理（经 signal 合并）。
   * 埋点 callType 复用 CHAT_WITH_TOOLS（看板聚合口径：工具调用；流式与否不分类）。
   * include_usage 400 护栏与 chatStream 相同。
   */
  async *chatWithToolsStream(
    params: LlmChatWithToolsStreamParams,
  ): AsyncGenerator<LlmToolStreamEvent> {
    const { apiUrl, apiKey } = this.resolveConnection(params.apiUrl, params.apiKey);
    const model = params.model || this.settings.get('LLM_MODEL') || 'deepseek-chat';
    const messages = [...params.messages];
    applyOllamaThinkPrefill(apiUrl, messages, params.thinkingParam);
    const startedAt = Date.now();

    const buildBody = (withUsage: boolean) =>
      JSON.stringify({
        model,
        messages,
        tools: params.tools,
        tool_choice: 'auto',
        ...buildThinkingFields(apiUrl, params.thinkingParam),
        stream: true,
        ...(withUsage ? { stream_options: { include_usage: true } } : {}),
        temperature: params.temperature ?? 0.7,
        max_tokens: params.maxTokens ?? 1024,
      });

    const metrics = {
      callType: 'CHAT_WITH_TOOLS' as const,
      model,
      promptChars: jsonChars(params.messages),
      temperature: params.temperature ?? 0.7,
      maxTokens: params.maxTokens ?? 1024,
      thinkingEnabled: params.thinkingParam ? params.thinkingParam.type === 'enabled' : null,
    };

    let endStatus: 'SUCCESS' | 'ABORTED' | 'ERROR' = 'SUCCESS';
    let usage: LlmToolStreamResult['usage'] = { inputTokens: null, outputTokens: null };
    let completionChars = 0;
    let errInfo: { errorClass?: string; errorMsg?: string } = {};

    try {
      let response = await fetch(`${apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: buildBody(true),
        signal: params.signal,
      });
      // include_usage 兼容护栏：仅 400 时去参重试一次（不改非 400 行为）
      if (!response.ok && response.status === 400) {
        await response.text().catch(() => '');
        response = await fetch(`${apiUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: buildBody(false),
          signal: params.signal,
        });
      }

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(`LLM API error: ${response.status} ${text.slice(0, 120)}`);
      }
      if (!response.body) {
        throw new Error('LLM API error: 空响应体');
      }

      // 行缓冲解析 SSE：text delta 实时产出；tool_calls / reasoning_content 按 index 拼装
      let content: string | null = null;
      let reasoningContent: string | null = null;
      const toolCalls: Array<{ id: string; name: string; arguments: string }> = [];

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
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
            let chunk: {
              usage?: { prompt_tokens?: number; completion_tokens?: number };
              choices?: Array<{
                delta?: {
                  content?: string | null;
                  reasoning_content?: string | null;
                  tool_calls?: Array<{
                    index?: number;
                    id?: string;
                    function?: { name?: string; arguments?: string };
                  }>;
                };
              }>;
            };
            try {
              chunk = JSON.parse(payload);
            } catch {
              continue;
            }
            if (chunk.usage) {
              usage = {
                inputTokens:
                  typeof chunk.usage.prompt_tokens === 'number' ? chunk.usage.prompt_tokens : null,
                outputTokens:
                  typeof chunk.usage.completion_tokens === 'number'
                    ? chunk.usage.completion_tokens
                    : null,
              };
            }
            const delta = chunk.choices?.[0]?.delta;
            if (!delta) continue;
            if (typeof delta.content === 'string' && delta.content) {
              content = (content ?? '') + delta.content;
              completionChars += delta.content.length;
              yield { type: 'text_delta', delta: delta.content };
            }
            if (delta.reasoning_content) {
              reasoningContent = (reasoningContent ?? '') + delta.reasoning_content;
            }
            for (const tc of delta.tool_calls ?? []) {
              const idx = tc.index ?? 0;
              if (!toolCalls[idx]) {
                toolCalls[idx] = { id: '', name: '', arguments: '' };
              }
              if (tc.id) toolCalls[idx].id = tc.id;
              if (tc.function?.name) toolCalls[idx].name += tc.function.name;
              if (tc.function?.arguments) toolCalls[idx].arguments += tc.function.arguments;
            }
          }
        }
      } finally {
        reader.releaseLock();
      }

      yield {
        type: 'result',
        result: { content, toolCalls: toolCalls.filter(Boolean), reasoningContent, usage },
      };
    } catch (e) {
      endStatus = params.signal?.aborted ? 'ABORTED' : 'ERROR';
      errInfo = classifyError(e, false);
      throw e;
    } finally {
      // 恰好一次埋点：正常结束/中途异常/消费方提前终止都经此收口
      this.recordTrace(params.trace, {
        ...metrics,
        status: endStatus,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        completionChars,
        latencyMs: Date.now() - startedAt,
        ...errInfo,
      });
    }
  }

  /**
   * 流式纯文本调用：逐 delta yield（供 Copilot 3 策略等 TTFT 敏感场景）。
   * 不用 response_format（json_object 与流式组合会拖垮 TTFT，既定设计）。
   * 不设内部超时——跟随调用方 signal（copilot 的 SSE 客户端断开 → abort）。
   * 埋点：请求带 stream_options.include_usage（末尾 usage chunk 的 choices 为空数组，
   * 既有 delta 取法天然安全）；个别网关对该字段 400 时去参重试一次（护栏，不改成功路径行为）。
   */
  async *chatStream(params: LlmChatStreamParams): AsyncGenerator<string> {
    const { apiUrl, apiKey } = this.resolveConnection(params.apiUrl, params.apiKey);
    const model = params.model || this.settings.get('LLM_MODEL') || 'deepseek-chat';
    const startedAt = Date.now();
    const messages = [
      { role: 'system', content: params.systemPrompt },
      { role: 'user', content: params.userContent },
    ];
    applyOllamaThinkPrefill(apiUrl, messages, params.thinkingParam);

    const buildBody = (withUsage: boolean) =>
      JSON.stringify({
        model,
        messages,
        ...buildThinkingFields(apiUrl, params.thinkingParam),
        stream: true,
        ...(withUsage ? { stream_options: { include_usage: true } } : {}),
        temperature: params.temperature ?? 0.7,
        max_tokens: params.maxTokens ?? 1024,
      });

    const metrics = {
      callType: 'CHAT_STREAM' as const,
      model,
      promptChars: jsonChars(messages),
      temperature: params.temperature ?? 0.7,
      maxTokens: params.maxTokens ?? 1024,
      thinkingEnabled: params.thinkingParam ? params.thinkingParam.type === 'enabled' : null,
    };

    let endStatus: 'SUCCESS' | 'ABORTED' | 'ERROR' = 'SUCCESS';
    let usage: { input: number | null; output: number | null } | null = null;
    let completionChars = 0;
    let errInfo: { errorClass?: string; errorMsg?: string } = {};

    try {
      let response = await fetch(`${apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: buildBody(true),
        signal: params.signal,
      });
      // include_usage 兼容护栏：仅 400 时去参重试一次（不改非 400 行为）
      if (!response.ok && response.status === 400) {
        await response.text().catch(() => '');
        response = await fetch(`${apiUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: buildBody(false),
          signal: params.signal,
        });
      }

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(`LLM API error: ${response.status} ${text.slice(0, 120)}`);
      }
      if (!response.body) {
        throw new Error('LLM API error: 空响应体');
      }

      // 行缓冲解析 SSE（data: {...} / data: [DONE]），只取文本 delta
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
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
            if (payload === '[DONE]') return;
            try {
              const json = JSON.parse(payload);
              if (json.usage) {
                usage = {
                  input:
                    typeof json.usage.prompt_tokens === 'number' ? json.usage.prompt_tokens : null,
                  output:
                    typeof json.usage.completion_tokens === 'number'
                      ? json.usage.completion_tokens
                      : null,
                };
              }
              const delta = json.choices?.[0]?.delta?.content;
              if (delta) {
                completionChars += delta.length;
                yield delta;
              }
            } catch {
              /* 跳过非法分片 */
            }
          }
        }
      } finally {
        reader.releaseLock();
      }
    } catch (e) {
      endStatus = params.signal?.aborted ? 'ABORTED' : 'ERROR';
      errInfo = classifyError(e, false);
      throw e;
    } finally {
      // 恰好一次埋点：正常结束/[DONE] 提前返回/中途异常/消费方提前终止都经此收口
      this.recordTrace(params.trace, {
        ...metrics,
        status: endStatus,
        inputTokens: usage?.input ?? null,
        outputTokens: usage?.output ?? null,
        completionChars,
        latencyMs: Date.now() - startedAt,
        ...errInfo,
      });
    }
  }

  /** 端点默认超时：本地 Ollama 模型生成慢（~20 tok/s 实测），放宽到 60s；云端保持 15s */
  private defaultTimeoutMs(apiUrl: string): number {
    return isOllamaEndpoint(apiUrl) ? 60_000 : 15_000;
  }

  /** 连接解析：场景参数优先，缺省回落全局平台参数 */
  private resolveConnection(apiUrl?: string | null, apiKey?: string | null) {
    const url = apiUrl ?? this.settings.get('LLM_API_URL');
    const key = apiKey ?? this.settings.get('LLM_API_KEY');
    if (!url || !key) {
      throw new Error('LLM_API_URL 或 LLM_API_KEY 未配置');
    }
    return { apiUrl: url, apiKey: key };
  }

  /** 埋点统一出口：trace 缺省（单测直 new）时静默跳过 */
  private recordTrace(
    meta: LlmTraceMeta | undefined,
    metrics: Omit<LlmCallLogDraft, keyof LlmTraceMeta>,
  ): void {
    this.trace?.record({ ...metrics, ...meta });
  }

  /** 所有非流式 /chat/completions 调用的单源：鉴权 / 超时 / 错误收敛 */
  private async complete(opts: {
    messages: Array<{ role: string; content: LlmMessageContent }>;
    model?: string;
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    apiUrl?: string;
    apiKey?: string;
    thinkingParam?: LlmThinkingParam;
    responseFormat?: { type: 'json_object' };
    callType?: 'CHAT' | 'CHAT_JSON';
    trace?: LlmCallTrace;
  }): Promise<string> {
    const { apiUrl, apiKey } = this.resolveConnection(opts.apiUrl, opts.apiKey);
    const model = opts.model || this.settings.get('LLM_MODEL') || 'deepseek-chat';
    const messages = [...opts.messages];
    applyOllamaThinkPrefill(apiUrl, messages, opts.thinkingParam);
    const startedAt = Date.now();

    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      opts.timeoutMs ?? this.defaultTimeoutMs(apiUrl),
    );

    const metrics = {
      callType: opts.callType ?? ('CHAT' as const),
      model,
      promptChars: jsonChars(opts.messages),
      temperature: opts.temperature ?? 0.7,
      maxTokens: opts.maxTokens ?? 1024,
      thinkingEnabled: opts.thinkingParam ? opts.thinkingParam.type === 'enabled' : null,
    };

    try {
      const response = await fetch(`${apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages,
          ...buildThinkingFields(apiUrl, opts.thinkingParam),
          ...(opts.responseFormat ? { response_format: opts.responseFormat } : {}),
          temperature: opts.temperature ?? 0.7,
          max_tokens: opts.maxTokens ?? 1024,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`LLM API error: ${response.status} ${errorText}`);
      }

      const data = await response.json();
      const content = data.choices?.[0]?.message?.content;
      if (!content) {
        throw new Error('LLM 返回空内容');
      }
      this.recordTrace(opts.trace, {
        ...metrics,
        status: 'SUCCESS',
        inputTokens: data.usage?.prompt_tokens ?? null,
        outputTokens: data.usage?.completion_tokens ?? null,
        completionChars: content.length,
        latencyMs: Date.now() - startedAt,
      });
      return content;
    } catch (e) {
      this.recordTrace(opts.trace, {
        ...metrics,
        status: controller.signal.aborted ? 'TIMEOUT' : 'ERROR',
        latencyMs: Date.now() - startedAt,
        ...classifyError(e, controller.signal.aborted),
      });
      throw e;
    } finally {
      clearTimeout(timeout);
    }
  }
}
