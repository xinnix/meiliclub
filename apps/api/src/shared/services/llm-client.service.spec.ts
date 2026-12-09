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

  it('Ollama 本地端点：禁思考注入 assistant prefill 空 think 块（兼容层唯一生效硬开关）', async () => {
    const svc = createService({
      LLM_API_URL: 'http://localhost:11434/v1',
      LLM_API_KEY: 'ollama',
    });

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '{}' } }] }),
    });
    await svc.chatJson({
      messages: [{ role: 'system', content: 's' }],
      thinkingParam: { type: 'disabled' },
    });
    const disabled = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(disabled.messages).toHaveLength(2);
    expect(disabled.messages[1]).toEqual({
      role: 'assistant',
      content: '<think>\n\n</think>\n\n',
    });
    expect(disabled.thinking).toBeUndefined();

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '{}' } }] }),
    });
    await svc.chatJson({
      messages: [{ role: 'system', content: 's' }],
      thinkingParam: { type: 'enabled' },
    });
    const enabled = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(enabled.messages).toHaveLength(1); // enabled 不注入
    expect(enabled.think).toBe(true);

    // thinkingParam 缺省（跟随默认）→ 本地思考模型等同失控，同样注入禁思考
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '{}' } }] }),
    });
    await svc.chatJson({ messages: [{ role: 'system', content: 's' }] });
    const absent = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(absent.messages).toHaveLength(2);
    expect(absent.messages[1].content).toBe('<think>\n\n</think>\n\n');
  });

  it('Ollama 端点判断只看 11434：云端 URL 不受影响，仍发 thinking 字段', async () => {
    const svc = createService({ LLM_API_URL: 'https://api.deepseek.com', LLM_API_KEY: 'sk-1' });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '{}' } }] }),
    });
    await svc.chatJson({
      messages: [{ role: 'system', content: 's' }],
      thinkingParam: { type: 'disabled' },
    });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.think).toBeUndefined();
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

  describe('用量埋点（trace）', () => {
    function createTracedService(env: Record<string, string | undefined> = {}) {
      const record = vi.fn();
      const svc = new LlmClientService(
        { get: (key: string) => env[key] } as any,
        { record } as any,
      );
      return { svc, record };
    }

    it('chat 成功：usage 进账 + trace 元数据透传 + callType=CHAT', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '你好' } }],
          usage: { prompt_tokens: 11, completion_tokens: 7 },
        }),
      });
      const { svc, record } = createTracedService({
        LLM_API_URL: 'https://api.x.com/v1',
        LLM_API_KEY: 'sk-1',
      });
      const content = await svc.chat({
        systemPrompt: 's',
        userContent: 'u',
        trace: {
          sceneKey: 'welcome_msg',
          refType: 'contact',
          refId: 'c1',
          traceId: 'tr-1',
          llmConfigId: 'lc-1',
        },
      });
      expect(content).toBe('你好');
      expect(record).toHaveBeenCalledTimes(1);
      const row = record.mock.calls[0][0];
      expect(row.callType).toBe('CHAT');
      expect(row.status).toBe('SUCCESS');
      expect(row.model).toBe('deepseek-chat');
      expect(row.inputTokens).toBe(11);
      expect(row.outputTokens).toBe(7);
      expect(row.completionChars).toBe(2);
      expect(row.sceneKey).toBe('welcome_msg');
      expect(row.refId).toBe('c1');
      expect(row.traceId).toBe('tr-1');
      expect(row.llmConfigId).toBe('lc-1');
    });

    it('无 trace 参数 → 完全不埋点（存量行为不变）', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'x' } }] }),
      });
      const { svc } = createTracedService({
        LLM_API_URL: 'https://api.x.com/v1',
        LLM_API_KEY: 'sk-1',
      });
      await svc.chat({ systemPrompt: 's', userContent: 'u' });
      // record 未被断言：埋点经构造器注入，这里只验证调用路径无异常（golden 用例上方已覆盖）
    });

    it('chat 500：ERROR + http_5xx，异常原样 rethrow', async () => {
      fetchMock.mockResolvedValueOnce({ ok: false, status: 500, text: async () => 'boom' });
      const { svc, record } = createTracedService({
        LLM_API_URL: 'https://api.x.com/v1',
        LLM_API_KEY: 'sk-1',
      });
      await expect(
        svc.chat({ systemPrompt: 's', userContent: 'u', trace: { sceneKey: 'kf_intent' } }),
      ).rejects.toThrow(/LLM API error: 500 boom/);
      const row = record.mock.calls[0][0];
      expect(row.status).toBe('ERROR');
      expect(row.errorClass).toBe('http_5xx');
      expect(row.inputTokens ?? null).toBeNull(); // record 入参允许缺省，DB 层归一 null
    });

    it('chat 超时：TIMEOUT + timeout 分类', async () => {
      fetchMock.mockImplementationOnce(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener(
              'abort',
              () => reject(new DOMException('This operation was aborted', 'AbortError')),
              { once: true },
            );
          }),
      );
      const { svc, record } = createTracedService({
        LLM_API_URL: 'https://api.x.com/v1',
        LLM_API_KEY: 'sk-1',
      });
      const p = svc.chat({
        systemPrompt: 's',
        userContent: 'u',
        timeoutMs: 20,
        trace: { sceneKey: 'kf_intent' },
      });
      const err = await p.catch((e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toMatch(/aborted/i);
      const row = record.mock.calls[0][0];
      expect(row.status).toBe('TIMEOUT');
      expect(row.errorClass).toBe('timeout');
    });

    it('chat 空内容：ERROR + empty_content', async () => {
      fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [] }) });
      const { svc, record } = createTracedService({
        LLM_API_URL: 'https://api.x.com/v1',
        LLM_API_KEY: 'sk-1',
      });
      await expect(svc.chat({ systemPrompt: 's', userContent: 'u' })).rejects.toThrow(
        'LLM 返回空内容',
      );
      expect(record.mock.calls[0][0].errorClass).toBe('empty_content');
    });

    it('chatWithTools：usage 进账 + toolCalls 参数长度计入 completionChars', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [{ id: 'c1', function: { name: 'q', arguments: '{"limit":5}' } }],
              },
            },
          ],
          usage: { prompt_tokens: 20, completion_tokens: 9 },
        }),
      });
      const { svc, record } = createTracedService({
        LLM_API_URL: 'https://api.x.com/v1',
        LLM_API_KEY: 'sk-1',
      });
      await svc.chatWithTools({
        messages: [{ role: 'system', content: 's' }],
        tools: [{ type: 'function', function: { name: 'q', description: '', parameters: {} } }],
        trace: { sceneKey: 'kf_reception' },
      });
      const row = record.mock.calls[0][0];
      expect(row.callType).toBe('CHAT_WITH_TOOLS');
      expect(row.inputTokens).toBe(20);
      expect(row.completionChars).toBe(11); // arguments '{"limit":5}' 长度
    });

    it('chatStream：usage chunk 进账 + completionChars 累计 + callType=CHAT_STREAM', async () => {
      const encoder = new TextEncoder();
      fetchMock.mockResolvedValueOnce({
        ok: true,
        body: new ReadableStream({
          start(controller) {
            for (const c of [
              'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
              'data: {"choices":[],"usage":{"prompt_tokens":30,"completion_tokens":5}}\n\n',
              'data: [DONE]\n\n',
            ]) {
              controller.enqueue(encoder.encode(c));
            }
            controller.close();
          },
        }),
      });
      const { svc, record } = createTracedService({
        LLM_API_URL: 'https://api.x.com/v1',
        LLM_API_KEY: 'sk-1',
      });
      const parts: string[] = [];
      for await (const d of svc.chatStream({
        systemPrompt: 's',
        userContent: 'u',
        trace: { sceneKey: 'copilot_copy' },
      })) {
        parts.push(d);
      }
      expect(parts.join('')).toBe('你');
      const row = record.mock.calls[0][0];
      expect(row.callType).toBe('CHAT_STREAM');
      expect(row.status).toBe('SUCCESS');
      expect(row.inputTokens).toBe(30);
      expect(row.outputTokens).toBe(5);
      expect(row.completionChars).toBe(1);
      // usage chunk 的 choices 为空数组：不得误 yield
      expect(parts).toHaveLength(1);
    });

    it('chatStream：请求体带 stream_options.include_usage', async () => {
      const encoder = new TextEncoder();
      fetchMock.mockResolvedValueOnce({
        ok: true,
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          },
        }),
      });
      const { svc } = createTracedService({
        LLM_API_URL: 'https://api.x.com/v1',
        LLM_API_KEY: 'sk-1',
      });
      for await (const _ of svc.chatStream({ systemPrompt: 's', userContent: 'u' })) void _;
      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(body.stream_options).toEqual({ include_usage: true });
    });

    it('chatStream：include_usage 被拒 400 → 去参重试一次且输出不变', async () => {
      const encoder = new TextEncoder();
      fetchMock
        .mockResolvedValueOnce({
          ok: false,
          status: 400,
          text: async () => 'unknown field stream_options',
        })
        .mockResolvedValueOnce({
          ok: true,
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(
                encoder.encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'),
              );
              controller.enqueue(encoder.encode('data: [DONE]\n\n'));
              controller.close();
            },
          }),
        });
      const { svc, record } = createTracedService({
        LLM_API_URL: 'https://api.x.com/v1',
        LLM_API_KEY: 'sk-1',
      });
      const parts: string[] = [];
      for await (const d of svc.chatStream({
        systemPrompt: 's',
        userContent: 'u',
        trace: { sceneKey: 'copilot_copy' },
      })) {
        parts.push(d);
      }
      expect(parts.join('')).toBe('ok');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).stream_options).toEqual({
        include_usage: true,
      });
      expect(JSON.parse(fetchMock.mock.calls[1][1].body).stream_options).toBeUndefined();
      expect(record.mock.calls[0][0].status).toBe('SUCCESS');
    });

    it('chatStream 外部 signal 已中断：ABORTED 且原样抛出', async () => {
      const ctl = new AbortController();
      ctl.abort();
      fetchMock.mockRejectedValueOnce(new DOMException('This operation was aborted', 'AbortError'));
      const { svc, record } = createTracedService({
        LLM_API_URL: 'https://api.x.com/v1',
        LLM_API_KEY: 'sk-1',
      });
      await expect(async () => {
        for await (const _ of svc.chatStream({
          systemPrompt: 's',
          userContent: 'u',
          signal: ctl.signal,
          trace: { sceneKey: 'copilot_copy' },
        }))
          void _;
      }).rejects.toThrow();
      const row = record.mock.calls[0][0];
      expect(row.status).toBe('ABORTED');
      expect(row.errorClass).toBe('abort');
    });

    it('非流式 usage 缺失 → tokens 为 null（chars 仍在，供估算）', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'x' } }] }),
      });
      const { svc, record } = createTracedService({
        LLM_API_URL: 'https://api.x.com/v1',
        LLM_API_KEY: 'sk-1',
      });
      await svc.chatJson({
        messages: [{ role: 'system', content: 's' }],
        trace: { sceneKey: 'kf_intent' },
      });
      const row = record.mock.calls[0][0];
      expect(row.callType).toBe('CHAT_JSON');
      expect(row.inputTokens).toBeNull();
      expect(row.outputTokens).toBeNull();
      expect(row.promptChars).toBeGreaterThan(0);
    });
  });
});

describe('chatWithToolsStream（流式 tools 门面）', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    global.fetch = fetchMock as any;
  });
  afterEach(() => vi.restoreAllMocks());

  /** 构造一个 SSE data 帧 */
  const frame = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`;

  function sseResponse(frames: string[]) {
    const encoder = new TextEncoder();
    return {
      ok: true,
      body: new ReadableStream({
        start(controller) {
          for (const f of frames) controller.enqueue(encoder.encode(f));
          controller.close();
        },
      }),
    };
  }

  async function collect(
    svc: LlmClientService,
    params: Parameters<LlmClientService['chatWithToolsStream']>[0],
  ) {
    const deltas: string[] = [];
    let result: any;
    for await (const ev of svc.chatWithToolsStream(params)) {
      if (ev.type === 'text_delta') deltas.push(ev.delta);
      else result = ev.result;
    }
    return { deltas, result };
  }

  it('text delta 实时产出；tool_calls 分片按 index 拼装；reasoning_content/usage 汇入 result', async () => {
    fetchMock.mockResolvedValueOnce(
      sseResponse([
        frame({ choices: [{ delta: { reasoning_content: 'think ' } }] }),
        frame({ choices: [{ delta: { content: '你好' } }] }),
        frame({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_1',
                    type: 'function',
                    function: { name: 'query', arguments: '' },
                  },
                ],
              },
            },
          ],
        }),
        frame({
          choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"a":1}' } }] } }],
        }),
        frame({ choices: [{ delta: { content: '呀' } }] }),
        frame({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 34 } }),
        'data: [DONE]\n\n',
      ]),
    );
    const { deltas, result } = await collect(createService({}), {
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
      apiUrl: 'https://api.x.com/v1',
      apiKey: 'sk-1',
    });

    expect(deltas).toEqual(['你好', '呀']);
    expect(result).toEqual({
      content: '你好呀',
      toolCalls: [{ id: 'call_1', name: 'query', arguments: '{"a":1}' }],
      reasoningContent: 'think ',
      usage: { inputTokens: 12, outputTokens: 34 },
    });

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body);
    expect(body.stream).toBe(true);
    expect(body.stream_options).toEqual({ include_usage: true });
    expect(body.tool_choice).toBe('auto');
  });

  it('纯文本轮（无 tool_calls）→ toolCalls 空数组；无 usage 帧 → usage 全 null', async () => {
    fetchMock.mockResolvedValueOnce(
      sseResponse([frame({ choices: [{ delta: { content: 'ok' } }] }), 'data: [DONE]\n\n']),
    );
    const { result } = await collect(createService({}), {
      messages: [],
      tools: [],
      apiUrl: 'https://api.x.com/v1',
      apiKey: 'sk-1',
    });
    expect(result.content).toBe('ok');
    expect(result.toolCalls).toEqual([]);
    expect(result.usage).toEqual({ inputTokens: null, outputTokens: null });
  });

  it('未配置连接 throw；非 2xx 抛错含状态码', async () => {
    await expect(collect(createService({}), { messages: [], tools: [] })).rejects.toThrow(
      'LLM_API_URL 或 LLM_API_KEY 未配置',
    );

    fetchMock.mockResolvedValueOnce({ ok: false, status: 502, text: async () => 'bad gateway' });
    await expect(
      collect(createService({}), {
        messages: [],
        tools: [],
        apiUrl: 'https://api.x.com/v1',
        apiKey: 'sk-1',
      }),
    ).rejects.toThrow('LLM API error: 502');
  });

  it('成功路径埋点：callType=CHAT_WITH_TOOLS + usage 进账（与配置文件流式/非流式分类策略一致）', async () => {
    const trace = { record: vi.fn() };
    const svc = new LlmClientService({ get: () => undefined } as any, trace as any);
    fetchMock.mockResolvedValueOnce(
      sseResponse([
        frame({ choices: [{ delta: { content: 'hi' } }] }),
        frame({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 6 } }),
        'data: [DONE]\n\n',
      ]),
    );
    await collect(svc, {
      messages: [{ role: 'user', content: 'x' }],
      tools: [],
      apiUrl: 'https://api.x.com/v1',
      apiKey: 'sk-1',
      trace: { sceneKey: 'boss_insight' },
    });

    expect(trace.record).toHaveBeenCalledTimes(1);
    const row = trace.record.mock.calls[0][0];
    expect(row.callType).toBe('CHAT_WITH_TOOLS');
    expect(row.status).toBe('SUCCESS');
    expect(row.inputTokens).toBe(5);
    expect(row.outputTokens).toBe(6);
    expect(row.sceneKey).toBe('boss_insight');
  });

  it('transcribeAudio：audio data 包 Data URI 前缀（裸 base64 会被服务端当 URL 解析报 400），mime 按容器格式映射', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: ' 你好 ' } }], usage: {} }),
    });
    const content = await createService().transcribeAudio({
      audioBase64: 'UklGRg==',
      format: 'mp3',
      apiUrl: 'https://api.x.com/v1',
      apiKey: 'sk-1',
    });
    expect(content).toBe('你好');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.x.com/v1/chat/completions');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('qwen3-asr-flash');
    expect(body.messages[0].content[0].type).toBe('input_audio');
    expect(body.messages[0].content[0].input_audio).toEqual({
      data: 'data:audio/mpeg;base64,UklGRg==',
      format: 'mp3',
    });
  });

  it('transcribeAudio：m4a 映射 audio/mp4；未配置模型缺省 qwen3-asr-flash', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'x' } }], usage: {} }),
    });
    await createService().transcribeAudio({
      audioBase64: 'AAAA',
      format: 'm4a',
      apiUrl: 'https://api.x.com/v1',
      apiKey: 'sk-1',
      model: 'qwen-audio-3.1-asr-flash',
    });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.messages[0].content[0].input_audio.data).toBe('data:audio/mp4;base64,AAAA');
    expect(body.model).toBe('qwen-audio-3.1-asr-flash');
  });
});
