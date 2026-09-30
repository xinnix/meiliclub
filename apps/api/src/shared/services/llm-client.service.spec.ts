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
});
