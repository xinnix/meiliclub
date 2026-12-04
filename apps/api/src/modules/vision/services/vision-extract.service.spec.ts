import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { VisionExtractError, VisionExtractService } from './vision-extract.service';
import type { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import type { LlmClientService } from '../../../shared/services/llm-client.service';

const Schema = z.object({ items: z.array(z.string()) });
const REQUEST = {
  sceneKey: 'skin_photo_vision' as const,
  systemPrompt: 'sys',
  instruction: '提取',
  image: { dataUri: 'data:image/jpeg;base64,QUJD' },
  schema: Schema,
  maxTokens: 8192,
  timeoutMs: 90_000,
  repairInstruction: (problem: string) => `有问题：${problem}，重新输出`,
  trace: { refType: 'user', refId: 'user_1' },
};

function createService(opts: { enabled?: boolean } = {}) {
  const agentResolver = {
    resolve: vi.fn(async () => ({
      enabled: opts.enabled ?? true,
      sceneKey: 'skin_photo_vision',
      apiUrl: 'https://api.x.com/v1',
      apiKey: 'sk-1',
      model: 'qwen3-vl-plus',
      llmConfigId: null,
      temperature: 0.1,
    })),
  } as unknown as AgentResolverService;
  const llmClient = { chatVisionJson: vi.fn() };
  return {
    service: new VisionExtractService(agentResolver, llmClient as unknown as LlmClientService),
    chatVisionJson: llmClient.chatVisionJson as ReturnType<typeof vi.fn>,
  };
}

describe('VisionExtractService（图片 → VLM → 契约）', () => {
  it('场景未启用 → NOT_CONFIGURED，不调用模型', async () => {
    const { service, chatVisionJson } = createService({ enabled: false });
    await expect(service.extract(REQUEST)).rejects.toMatchObject({ reason: 'NOT_CONFIGURED' });
    expect(chatVisionJson).not.toHaveBeenCalled();
  });

  it('一次成功：图片与指令在同一条 user 消息里', async () => {
    const { service, chatVisionJson } = createService();
    chatVisionJson.mockResolvedValueOnce('{"items":["补水"]}');
    const result = await service.extract(REQUEST);

    expect(result).toMatchObject({ data: { items: ['补水'] }, attempts: 1 });
    const params = chatVisionJson.mock.calls[0][0];
    expect(params.messages[1].content).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } },
      { type: 'text', text: '提取' },
    ]);
    expect(params).toMatchObject({ model: 'qwen3-vl-plus', maxTokens: 8192, timeoutMs: 90_000 });
    expect(params.trace).toMatchObject({ sceneKey: 'skin_photo_vision', refId: 'user_1' });
  });

  it('输出不合约 → 带着问题自纠一次', async () => {
    const { service, chatVisionJson } = createService();
    chatVisionJson
      .mockResolvedValueOnce('{"items":42}')
      .mockResolvedValueOnce('{"items":["舒缓"]}');
    const result = await service.extract(REQUEST);

    expect(result).toMatchObject({ data: { items: ['舒缓'] }, attempts: 2 });
    const retryMessages = chatVisionJson.mock.calls[1][0].messages;
    expect(retryMessages).toHaveLength(4);
    expect(retryMessages[2]).toEqual({ role: 'assistant', content: '{"items":42}' });
    expect(retryMessages[3].content).toContain('items');
  });

  it('截断的 JSON 两次都不合约 → INVALID_OUTPUT', async () => {
    const { service, chatVisionJson } = createService();
    chatVisionJson.mockResolvedValue('{"items":["补水"');
    await expect(service.extract(REQUEST)).rejects.toMatchObject({
      reason: 'INVALID_OUTPUT',
      message: expect.stringContaining('截断'),
    });
    expect(chatVisionJson).toHaveBeenCalledTimes(2);
  });

  it('端点拒绝 response_format（4xx）→ 去掉后重试，不计入自纠次数', async () => {
    const { service, chatVisionJson } = createService();
    chatVisionJson
      .mockRejectedValueOnce(new Error('LLM API error: 400 response_format is not supported'))
      .mockResolvedValueOnce('{"items":["舒缓"]}');
    const result = await service.extract(REQUEST);

    expect(result).toMatchObject({ attempts: 1 });
    expect(chatVisionJson.mock.calls[0][0].responseFormat).toBe(true);
    expect(chatVisionJson.mock.calls[1][0].responseFormat).toBe(false);
  });

  it('调用失败（非 4xx）→ CALL_FAILED，不重试', async () => {
    const { service, chatVisionJson } = createService();
    chatVisionJson.mockRejectedValue(new Error('LLM API error: 500 boom'));
    const error = await service.extract(REQUEST).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VisionExtractError);
    expect(error).toMatchObject({ reason: 'CALL_FAILED' });
    expect(chatVisionJson).toHaveBeenCalledTimes(1);
  });
});
