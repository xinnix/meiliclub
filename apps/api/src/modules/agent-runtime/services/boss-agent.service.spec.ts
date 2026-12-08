import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BossAgentChatEvent } from '@meiliclub/shared';
import { BossAgentService } from './boss-agent.service';
import { ToolRegistryService } from './tool-registry.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { z } from 'zod';

/**
 * Boss Agent 行为测试：录制 OpenAI 流式帧回放（mock fetch），
 * 验证多轮工具循环、事件序列、轮数上限、场景停用降级。
 */

/** 构造一个 OpenAI chunk 的 SSE data 帧 */
function frame(obj: unknown): string {
  return `data: ${JSON.stringify(obj)}\n\n`;
}

/** 第一轮：一次 tool_call（分片拼装 name + arguments） */
function toolCallFrames(toolName: string, argsJson: string) {
  return [
    frame({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: 'call_1',
                type: 'function',
                function: { name: toolName, arguments: '' },
              },
            ],
          },
        },
      ],
    }),
    frame({
      choices: [
        {
          delta: {
            tool_calls: [{ index: 0, function: { arguments: argsJson } }],
          },
        },
      ],
    }),
    frame({
      choices: [{ delta: {}, finish_reason: 'tool_calls' }],
    }),
  ];
}

/** 最终轮：文本 delta + usage + DONE */
function textFrames(text: string, usage = { prompt_tokens: 120, completion_tokens: 40 }) {
  return [
    frame({ choices: [{ delta: { content: text } }] }),
    frame({ choices: [], usage }),
    'data: [DONE]\n\n',
  ];
}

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

describe('BossAgentService.chat', () => {
  let registry: ToolRegistryService;
  let service: BossAgentService;
  let fetchMock: ReturnType<typeof vi.fn>;
  const events: BossAgentChatEvent[] = [];

  function setup(opts: { resolved?: Record<string, unknown>; toolOk?: boolean } = {}) {
    registry = new ToolRegistryService();
    registry.register([
      {
        name: 'query_sales_overview',
        label: '销售概览',
        platform: 'meiliclub',
        description: '概览',
        inputSchema: z.object({ preset: z.string() }),
        execute: async () =>
          opts.toolOk === false ? Promise.reject(new Error('db down')) : { revenueYuan: '100.00' },
      },
    ]);
    const agentResolver = {
      resolve: vi.fn().mockResolvedValue(
        opts.resolved ?? {
          enabled: true,
          apiUrl: 'https://api.x.com/v1',
          apiKey: 'sk-1',
          model: 'deepseek-chat',
          temperature: null,
          personaPrompt: '说话简短',
        },
      ),
    } as any;
    service = new BossAgentService(
      agentResolver,
      registry,
      // 真 LlmClientService：fetch 已 stub 全局，SSE 帧录制直接复用
      new LlmClientService({ get: () => undefined } as any),
    );
    events.length = 0;
  }

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('两轮工具循环：delta → tool_start/tool_end → done，第二次请求回填 tool 消息', async () => {
    setup();
    fetchMock
      .mockResolvedValueOnce(sseResponse(toolCallFrames('query_sales_overview', '{"preset":"7d"}')))
      .mockResolvedValueOnce(sseResponse(textFrames('近7天营收100元')));

    await service.chat(
      [{ role: 'user', content: '上周卖的怎么样' }],
      { id: 'admin_1' },
      new AbortController().signal,
      (e) => events.push(e),
    );

    const types = events.map((e) => e.type);
    expect(types).toEqual(['tool_start', 'tool_end', 'delta', 'done']);
    expect(events.find((e) => e.type === 'tool_end')).toMatchObject({
      name: 'query_sales_overview',
      ok: true,
    });
    const done = events.find((e) => e.type === 'done') as any;
    expect(done.usage).toEqual({ inputTokens: 120, outputTokens: 40 });

    // 第二次请求的 messages 含 assistant(tool_calls) + tool 结果
    const secondBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    const roles = secondBody.messages.map((m: any) => m.role);
    expect(roles).toEqual(['system', 'user', 'assistant', 'tool']);
    expect(secondBody.messages[2].tool_calls[0].function.name).toBe('query_sales_overview');
    expect(secondBody.messages[3].tool_call_id).toBe('call_1');
    expect(secondBody.messages[3].content).toContain('100.00');
    // tools 声明进请求
    expect(secondBody.tools[0].function.name).toBe('query_sales_overview');
  });

  it('工具抛错 → tool_end ok=false + isError 内容回填，循环继续（LLM 可自纠）', async () => {
    setup({ toolOk: false });
    fetchMock
      .mockResolvedValueOnce(
        sseResponse(toolCallFrames('query_sales_overview', '{"preset":"bad"}')),
      )
      .mockResolvedValueOnce(sseResponse(textFrames('查询失败了')));

    await service.chat(
      [{ role: 'user', content: 'q' }],
      { id: 'admin_1' },
      new AbortController().signal,
      (e) => events.push(e),
    );

    expect(events.find((e) => e.type === 'tool_end')).toMatchObject({ ok: false });
    const toolMsg = JSON.parse(fetchMock.mock.calls[1][1].body).messages.find(
      (m: any) => m.role === 'tool',
    );
    expect(toolMsg.content).toContain('db down');
  });

  it('每轮都调工具 → 轮数上限 error 事件（默认 6 轮）', async () => {
    setup();
    fetchMock.mockImplementation(async () =>
      sseResponse(toolCallFrames('query_sales_overview', '{"preset":"7d"}')),
    );

    await service.chat(
      [{ role: 'user', content: 'q' }],
      { id: 'admin_1' },
      new AbortController().signal,
      (e) => events.push(e),
    );

    expect(events[events.length - 1]).toMatchObject({ type: 'error' });
    expect((events[events.length - 1] as any).message).toContain('轮数达上限');
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('场景停用 → 直接 error 事件，不打 LLM', async () => {
    setup({ resolved: { enabled: false, apiUrl: null, apiKey: null, model: null } });
    await service.chat(
      [{ role: 'user', content: 'q' }],
      { id: 'admin_1' },
      new AbortController().signal,
      (e) => events.push(e),
    );
    expect(events).toEqual([expect.objectContaining({ type: 'error' })]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('systemPrompt：骨架 + persona 叠加段', async () => {
    setup();
    fetchMock.mockResolvedValueOnce(sseResponse(textFrames('ok')));
    await service.chat(
      [{ role: 'user', content: 'q' }],
      { id: 'admin_1' },
      new AbortController().signal,
      (e) => events.push(e),
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[0].content).toContain('经营数据分析助手');
    expect(body.messages[0].content).toContain('## 人设与语气（运营配置，优先遵守）');
    expect(body.messages[0].content).toContain('说话简短');
  });

  it('历史超限（>40 条）→ BossChatHistorySchema 拒绝并抛错', async () => {
    setup();
    const history = Array.from({ length: 41 }, (_, i) => ({
      role: 'user' as const,
      content: `m${i}`,
    }));
    await expect(
      service.chat(history, { id: 'admin_1' }, new AbortController().signal, (e) => events.push(e)),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
