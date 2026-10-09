import { Injectable } from '@nestjs/common';
import { SettingsService } from '../../modules/settings/settings.service';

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
}

/** DeepSeek thinking 参数（AgentResolver 解析的 thinkingParam 原样透传） */
export type LlmThinkingParam = { type: 'enabled' | 'disabled' } | null;

export interface LlmChatJsonParams {
  /** 完整消息数组（含 system 首条），由调用方组装（如 KF 的 buildChatMessages 产物） */
  messages: Array<{ role: string; content: string }>;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  apiUrl?: string;
  apiKey?: string;
  /** null/省略 = 不发 thinking 字段（跟随模型默认） */
  thinkingParam?: LlmThinkingParam;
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
}

/**
 * 共享 LLM 调用客户端（OpenAI 兼容 /chat/completions；chat/chatJson 非流式，chatStream 流式）。
 * 基础设施配置读平台参数（LLM_API_URL / LLM_API_KEY / LLM_MODEL），
 * 场景差异（连接/人设/模型/温度）由 AgentResolver 解析 AgentProfile 后经参数传入。
 * 调用失败 throw，由调用方决定降级策略。
 */
@Injectable()
export class LlmClientService {
  constructor(private readonly settings: SettingsService) {}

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
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userContent },
      ],
    });
  }

  /**
   * JSON mode 单次调用：固定 response_format json_object + 可选 thinking 透传。
   * 与 chat() 同为非流式，一次调用一次超时（不重试），失败 throw 由调用方降级。
   */
  async chatJson(params: LlmChatJsonParams): Promise<string> {
    return this.complete({
      model: params.model,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
      timeoutMs: params.timeoutMs,
      apiUrl: params.apiUrl,
      apiKey: params.apiKey,
      thinkingParam: params.thinkingParam,
      messages: params.messages,
      responseFormat: { type: 'json_object' },
    });
  }

  /**
   * 非流式 tools 调用（OpenAI tools 协议）：tool_choice auto，不用 response_format
   * （json_object 与 tools 并用在兼容端点不稳；JSON 契约由 prompt 协议 + 调用方解析降级兜底）。
   * content 为空 + toolCalls 非空是合法响应（工具轮次），不视为错误。
   */
  async chatWithTools(params: LlmChatWithToolsParams): Promise<LlmAssistantMessage> {
    const { apiUrl, apiKey } = this.resolveConnection(params.apiUrl, params.apiKey);
    const model = params.model || this.settings.get('LLM_MODEL') || 'deepseek-chat';

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), params.timeoutMs ?? 15_000);

    try {
      const response = await fetch(`${apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: params.messages,
          tools: params.tools,
          tool_choice: 'auto',
          ...(params.thinkingParam ? { thinking: params.thinkingParam } : {}),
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
      return {
        content: message?.content ?? null,
        toolCalls: rawCalls.map((c) => ({
          id: c.id ?? '',
          name: c.function?.name ?? '',
          arguments: c.function?.arguments ?? '',
        })),
        finishReason: data.choices?.[0]?.finish_reason ?? null,
        reasoningContent: message?.reasoning_content ?? null,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * 流式纯文本调用：逐 delta yield（供 Copilot 3 策略等 TTFT 敏感场景）。
   * 不用 response_format（json_object 与流式组合会拖垮 TTFT，既定设计）。
   * 不设内部超时——跟随调用方 signal（copilot 的 SSE 客户端断开 → abort）。
   */
  async *chatStream(params: LlmChatStreamParams): AsyncGenerator<string> {
    const { apiUrl, apiKey } = this.resolveConnection(params.apiUrl, params.apiKey);
    const model = params.model || this.settings.get('LLM_MODEL') || 'deepseek-chat';

    const response = await fetch(`${apiUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: params.systemPrompt },
          { role: 'user', content: params.userContent },
        ],
        ...(params.thinkingParam ? { thinking: params.thinkingParam } : {}),
        stream: true,
        temperature: params.temperature ?? 0.7,
        max_tokens: params.maxTokens ?? 1024,
      }),
      signal: params.signal,
    });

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
            const delta = json.choices?.[0]?.delta?.content;
            if (delta) yield delta;
          } catch {
            /* 跳过非法分片 */
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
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

  /** 所有非流式 /chat/completions 调用的单源：鉴权 / 超时 / 错误收敛 */
  private async complete(opts: {
    messages: Array<{ role: string; content: string }>;
    model?: string;
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    apiUrl?: string;
    apiKey?: string;
    thinkingParam?: LlmThinkingParam;
    responseFormat?: { type: 'json_object' };
  }): Promise<string> {
    const { apiUrl, apiKey } = this.resolveConnection(opts.apiUrl, opts.apiKey);
    const model = opts.model || this.settings.get('LLM_MODEL') || 'deepseek-chat';

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15_000);

    try {
      const response = await fetch(`${apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: opts.messages,
          ...(opts.thinkingParam ? { thinking: opts.thinkingParam } : {}),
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
      return content;
    } finally {
      clearTimeout(timeout);
    }
  }
}
