import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LlmClientService } from './llm-client.service';

function createService(env: Record<string, string | undefined> = {}) {
  const settings = { get: (key: string) => env[key] } as any;
  return new LlmClientService(settings);
}

describe('LlmClientService', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    global.fetch = fetchMock as any;
  });
  afterEach(() => vi.restoreAllMocks());

  it('isConfigured：URL 与 KEY 齐备才为 true', () => {
    expect(createService({}).isConfigured()).toBe(false);
    expect(createService({ LLM_API_URL: 'https://api.x.com/v1' }).isConfigured()).toBe(false);
    expect(
      createService({ LLM_API_URL: 'https://api.x.com/v1', LLM_API_KEY: 'sk-1' }).isConfigured(),
    ).toBe(true);
  });

  it('chat：未配置时 throw', async () => {
    await expect(createService({}).chat({ systemPrompt: 's', userContent: 'u' })).rejects.toThrow(
      'LLM_API_URL 或 LLM_API_KEY 未配置',
    );
  });

  it('chat：成功返回 content；model/temperature 覆盖进 body', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '你好呀' } }] }),
    });
    const content = await createService({
      LLM_API_URL: 'https://api.x.com/v1',
      LLM_API_KEY: 'sk-1',
      LLM_MODEL: 'global-model',
    }).chat({ systemPrompt: 's', userContent: 'u', model: 'override-model', temperature: 0.9 });
    expect(content).toBe('你好呀');

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body);
    expect(init.headers.Authorization).toBe('Bearer sk-1');
    expect(body.model).toBe('override-model');
    expect(body.temperature).toBe(0.9);
    expect(body.messages).toEqual([
      { role: 'system', content: 's' },
      { role: 'user', content: 'u' },
    ]);
  });

  it('chat：无覆盖时用全局 LLM_MODEL，缺省 deepseek-chat', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'x' } }] }),
    });
    const svc = createService({ LLM_API_URL: 'https://api.x.com/v1', LLM_API_KEY: 'sk-1' });
    await svc.chat({ systemPrompt: 's', userContent: 'u' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('deepseek-chat');
  });

  it('chat：场景连接覆盖（apiUrl/apiKey）优先于全局，全局未配置也可用', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'x' } }] }),
    });
    const svc = createService({}); // 全局未配置
    expect(svc.isConfigured()).toBe(false);
    expect(svc.isConfigured({ apiUrl: 'https://scene.x.com/v1', apiKey: 'sk-scene' })).toBe(true);

    await svc.chat({
      systemPrompt: 's',
      userContent: 'u',
      apiUrl: 'https://scene.x.com/v1',
      apiKey: 'sk-scene',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://scene.x.com/v1/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer sk-scene');
  });

  it('chat：HTTP 非 200 throw（含响应体摘要）', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, text: async () => 'boom' });
    const svc = createService({ LLM_API_URL: 'https://api.x.com/v1', LLM_API_KEY: 'sk-1' });
    await expect(svc.chat({ systemPrompt: 's', userContent: 'u' })).rejects.toThrow(
      /LLM API error: 500/,
    );
  });

  it('chat：空内容 throw', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [] }) });
    const svc = createService({ LLM_API_URL: 'https://api.x.com/v1', LLM_API_KEY: 'sk-1' });
    await expect(svc.chat({ systemPrompt: 's', userContent: 'u' })).rejects.toThrow(
      'LLM 返回空内容',
    );
  });

  it('chatJson：response_format json_object + 多轮 messages + thinking 透传', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '{"reply":"x"}' } }] }),
    });
    const svc = createService({ LLM_API_URL: 'https://api.x.com/v1', LLM_API_KEY: 'sk-1' });
    const content = await svc.chatJson({
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'q1' },
        { role: 'assistant', content: 'a1' },
        { role: 'user', content: 'q2' },
      ],
      model: 'deepseek-chat',
      temperature: 0.3,
      maxTokens: 1024,
      thinkingParam: { type: 'enabled' },
    });
    expect(content).toBe('{"reply":"x"}');

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.thinking).toEqual({ type: 'enabled' });
    expect(body.temperature).toBe(0.3);
    expect(body.max_tokens).toBe(1024);
    expect(body.messages).toHaveLength(4);
  });

  it('chatJson：thinkingParam null/省略 → 不发 thinking 字段（跟随模型默认）', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '{}' } }] }),
    });
    const svc = createService({ LLM_API_URL: 'https://api.x.com/v1', LLM_API_KEY: 'sk-1' });
    await svc.chatJson({ messages: [{ role: 'system', content: 's' }] });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).thinking).toBeUndefined();

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '{}' } }] }),
    });
    await svc.chatJson({ messages: [{ role: 'system', content: 's' }], thinkingParam: null });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).thinking).toBeUndefined();
  });

  it('chatJson：未配置连接 throw；HTTP 错误/空内容与 chat 同语义', async () => {
    await expect(
      createService({}).chatJson({ messages: [{ role: 'system', content: 's' }] }),
    ).rejects.toThrow('LLM_API_URL 或 LLM_API_KEY 未配置');

    const svc = createService({ LLM_API_URL: 'https://api.x.com/v1', LLM_API_KEY: 'sk-1' });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 502, text: async () => 'bad gateway' });
    await expect(svc.chatJson({ messages: [{ role: 'system', content: 's' }] })).rejects.toThrow(
      /LLM API error: 502/,
    );

    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [] }) });
    await expect(svc.chatJson({ messages: [{ role: 'system', content: 's' }] })).rejects.toThrow(
      'LLM 返回空内容',
    );
  });

  it('chatStream：解析 SSE delta 逐段 yield；stream:true + thinking 透传', async () => {
    const encoder = new TextEncoder();
    fetchMock.mockResolvedValueOnce({
      ok: true,
      body: new ReadableStream({
        start(controller) {
          for (const c of [
            'data: {"choices":[{"delta":{"content":"你好"}}]}\n\n',
            'data: {"choices":[{"delta":{"content":"，世界"}}]}\n\n',
            'data: [DONE]\n\n',
          ]) {
            controller.enqueue(encoder.encode(c));
          }
          controller.close();
        },
      }),
    });
    const svc = createService({ LLM_API_URL: 'https://api.x.com/v1', LLM_API_KEY: 'sk-1' });
    const parts: string[] = [];
    for await (const delta of svc.chatStream({
      systemPrompt: 's',
      userContent: 'u',
      thinkingParam: { type: 'enabled' },
      maxTokens: 400,
    })) {
      parts.push(delta);
    }
    expect(parts.join('')).toBe('你好，世界');

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body);
    expect(body.stream).toBe(true);
    expect(body.thinking).toEqual({ type: 'enabled' });
    expect(body.max_tokens).toBe(400);
    expect(body.response_format).toBeUndefined(); // 流式不用 json_object（TTFT 既定设计）
  });

  it('chatStream：非 2xx 抛错（含状态码）；空响应体也抛', async () => {
    const svc = createService({ LLM_API_URL: 'https://api.x.com/v1', LLM_API_KEY: 'sk-1' });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401, text: async () => 'unauthorized' });
    await expect(async () => {
      for await (const _ of svc.chatStream({ systemPrompt: 's', userContent: 'u' })) void _;
    }).rejects.toThrow(/LLM API error: 401/);

    fetchMock.mockResolvedValueOnce({ ok: true, body: null });
    await expect(async () => {
      for await (const _ of svc.chatStream({ systemPrompt: 's', userContent: 'u' })) void _;
    }).rejects.toThrow(/LLM API error/);
  });

  it('chat：thinkingParam 透传进请求体', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'x' } }] }),
    });
    const svc = createService({ LLM_API_URL: 'https://api.x.com/v1', LLM_API_KEY: 'sk-1' });
    await svc.chat({
      systemPrompt: 's',
      userContent: 'u',
      thinkingParam: { type: 'disabled' },
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).thinking).toEqual({ type: 'disabled' });
  });

  describe('chatWithTools', () => {
    const TOOLS = [
      {
        type: 'function' as const,
        function: {
          name: 'query_my_orders',
          description: '查我的订单',
          parameters: { type: 'object', properties: {} },
        },
      },
    ];

    it('请求体含 tools/tool_choice:auto，不含 response_format；tool_calls 扁平映射', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: null,
                reasoning_content: '需要查订单发货状态',
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: { name: 'query_my_orders', arguments: '{"limit":5}' },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        }),
      });
      const svc = createService({ LLM_API_URL: 'https://api.x.com/v1', LLM_API_KEY: 'sk-1' });
      const msg = await svc.chatWithTools({
        messages: [{ role: 'system', content: 's' }],
        tools: TOOLS,
        model: 'test-model',
      });
      expect(msg).toEqual({
        content: null,
        toolCalls: [{ id: 'call_1', name: 'query_my_orders', arguments: '{"limit":5}' }],
        finishReason: 'tool_calls',
        reasoningContent: '需要查订单发货状态',
      });

      const [, init] = fetchMock.mock.calls[0];
      const body = JSON.parse(init.body);
      expect(body.tools).toEqual(TOOLS);
      expect(body.tool_choice).toBe('auto');
      expect(body.response_format).toBeUndefined(); // tools 与 json_object 不并用（兼容性既定设计）
      expect(body.model).toBe('test-model');
    });

    it('纯文本响应（无 tool_calls）→ content + 空 toolCalls；缺字段容错', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '{"reply":"ok"}' }, finish_reason: 'stop' }],
        }),
      });
      const svc = createService({ LLM_API_URL: 'https://api.x.com/v1', LLM_API_KEY: 'sk-1' });
      const msg = await svc.chatWithTools({ messages: [], tools: TOOLS });
      expect(msg.content).toBe('{"reply":"ok"}');
      expect(msg.toolCalls).toEqual([]);
      expect(msg.finishReason).toBe('stop');
      expect(msg.reasoningContent).toBeNull(); // 无 reasoning_content 的端点 → null，不回填
    });

    it('未配置连接 throw；HTTP 非 2xx throw', async () => {
      const svc = createService({});
      await expect(svc.chatWithTools({ messages: [], tools: TOOLS })).rejects.toThrow(
        'LLM_API_URL 或 LLM_API_KEY 未配置',
      );

      const svc2 = createService({ LLM_API_URL: 'https://api.x.com/v1', LLM_API_KEY: 'sk-1' });
      fetchMock.mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'no tools' });
      await expect(svc2.chatWithTools({ messages: [], tools: TOOLS })).rejects.toThrow(
        /LLM API error: 404/,
      );
    });
  });
});
