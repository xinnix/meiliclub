import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runToolLoop, ToolLoopMaxTurnsError } from './agent-loop';
import type { LlmToolStreamEvent } from '../../../shared/services/llm-client.service';

/**
 * 统一工具循环内核测试：三场景共享机制的关键行为——
 * 流式 reasoning_content 回填（DeepSeek thinking 模型 400 修复）、事件序列、
 * 轮数熔断类型、JSON 契约自纠、args 非法 JSON 喂原串。
 * （非流式回填/白名单/clamp 等场景协议已由 KfAgentService.spec 覆盖。）
 */

function makeLlmClient() {
  return {
    chatWithTools: vi.fn(),
    chatWithToolsStream: vi.fn(),
  };
}

function streamOf(events: LlmToolStreamEvent[]) {
  return (async function* () {
    for (const e of events) yield e;
  })();
}

const TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'query_x',
      description: '查',
      parameters: { type: 'object', properties: {} },
    },
  },
];

function baseOpts(
  llmClient: ReturnType<typeof makeLlmClient>,
  extra: Record<string, unknown> = {},
) {
  return {
    llmClient,
    apiUrl: 'https://api.x.com/v1',
    apiKey: 'sk-1',
    model: 'test-model',
    messages: [{ role: 'user', content: 'q' }],
    toolSpecs: TOOLS,
    executeTool: vi.fn().mockResolvedValue({ ok: true, content: '{"ok":1}', result: { ok: 1 } }),
    clamp: { maxTurns: 3, totalBudgetMs: 30_000, turnTimeoutMs: 10_000 },
    ...extra,
  };
}

describe('runToolLoop（统一内核）', () => {
  let llmClient: ReturnType<typeof makeLlmClient>;
  beforeEach(() => {
    llmClient = makeLlmClient();
  });

  it('流式：reasoning_content 回填下一轮 assistant 消息（DeepSeek thinking 模型缺它直接 400）', async () => {
    llmClient.chatWithToolsStream
      .mockReturnValueOnce(
        streamOf([
          {
            type: 'result',
            result: {
              content: null,
              toolCalls: [{ id: 'c1', name: 'query_x', arguments: '{}' }],
              reasoningContent: 'chain of thought',
              usage: { inputTokens: 1, outputTokens: 1 },
            },
          },
        ]),
      )
      .mockReturnValueOnce(
        streamOf([
          {
            type: 'result',
            result: {
              content: '最终回答',
              toolCalls: [],
              reasoningContent: null,
              usage: { inputTokens: 2, outputTokens: 2 },
            },
          },
        ]),
      );
    const events: unknown[] = [];
    const r = await runToolLoop({
      ...baseOpts(llmClient),
      streaming: true,
      onEvent: (e: unknown) => events.push(e),
    } as any);

    expect(r.content).toBe('最终回答');
    expect(r.usage).toEqual({ inputTokens: 3, outputTokens: 3 }); // 全轮累加

    // 第二轮请求体：assistant 消息带 reasoning_content + tool_calls，tool 结果回填
    const secondMessages = llmClient.chatWithToolsStream.mock.calls[1][0].messages;
    expect(secondMessages).toHaveLength(3);
    expect(secondMessages[1]).toMatchObject({
      role: 'assistant',
      reasoning_content: 'chain of thought',
    });
    expect((secondMessages[1] as any).tool_calls[0].id).toBe('c1');
    expect(secondMessages[2]).toMatchObject({ role: 'tool', tool_call_id: 'c1' });
  });

  it('流式：delta 逐段转发 → tool_start/tool_end → done（usage 全轮累加）', async () => {
    llmClient.chatWithToolsStream
      .mockReturnValueOnce(
        streamOf([
          { type: 'text_delta', delta: '先查' },
          {
            type: 'result',
            result: {
              content: '先查',
              toolCalls: [{ id: 'c1', name: 'query_x', arguments: '{}' }],
              reasoningContent: null,
              usage: { inputTokens: 10, outputTokens: 5 },
            },
          },
        ]),
      )
      .mockReturnValueOnce(
        streamOf([
          { type: 'text_delta', delta: '答' },
          {
            type: 'result',
            result: {
              content: '答',
              toolCalls: [],
              reasoningContent: null,
              usage: { inputTokens: 20, outputTokens: 6 },
            },
          },
        ]),
      );
    const events: any[] = [];
    await runToolLoop({
      ...baseOpts(llmClient),
      streaming: true,
      onEvent: (e: unknown) => events.push(e),
    } as any);

    expect(events.map((e) => e.type)).toEqual(['delta', 'tool_start', 'tool_end', 'delta', 'done']);
    expect(events.find((e) => e.type === 'tool_start')).toMatchObject({
      name: 'query_x',
      label: 'query_x',
    });
    expect(events.find((e) => e.type === 'tool_end')).toMatchObject({ ok: true });
    expect(events[events.length - 1].usage).toEqual({ inputTokens: 30, outputTokens: 11 });
  });

  it('toolLabels：tool_start 事件携带中文短名', async () => {
    llmClient.chatWithToolsStream
      .mockImplementationOnce(() =>
        streamOf([
          {
            type: 'result',
            result: {
              content: null,
              toolCalls: [{ id: 'c1', name: 'query_x', arguments: '{}' }],
              reasoningContent: null,
              usage: null,
            },
          },
        ]),
      )
      .mockImplementationOnce(() =>
        streamOf([
          {
            type: 'result',
            result: { content: 'ok', toolCalls: [], reasoningContent: null, usage: null },
          },
        ]),
      );
    const events: any[] = [];
    await runToolLoop({
      ...baseOpts(llmClient),
      streaming: true,
      toolLabels: { query_x: '查询' },
      onEvent: (e: unknown) => events.push(e),
    } as any);
    expect(events.find((e) => e.type === 'tool_start')).toMatchObject({
      name: 'query_x',
      label: '查询',
    });
  });

  it('每轮都 tool_calls → ToolLoopMaxTurnsError（调用方按场景处置）', async () => {
    llmClient.chatWithToolsStream.mockImplementation(() =>
      streamOf([
        {
          type: 'result',
          result: {
            content: null,
            toolCalls: [{ id: 'c', name: 'query_x', arguments: '{}' }],
            reasoningContent: null,
            usage: null,
          },
        },
      ]),
    );
    await expect(runToolLoop({ ...baseOpts(llmClient), streaming: true } as any)).rejects.toThrow(
      ToolLoopMaxTurnsError,
    );
    expect(llmClient.chatWithToolsStream).toHaveBeenCalledTimes(3);
  });

  it('非流式 JSON 契约：parse 失败 → 自纠重试一次（不带工具、temperature 0、指令入栈）', async () => {
    llmClient.chatWithTools
      .mockResolvedValueOnce({
        content: '抱歉没查到呢',
        toolCalls: [],
        finishReason: 'stop',
        reasoningContent: null,
      })
      .mockResolvedValueOnce({
        content: '{"reply":"ok","newState":"GREETING"}',
        toolCalls: [],
        finishReason: 'stop',
        reasoningContent: null,
      });
    const r = await runToolLoop({
      ...baseOpts(llmClient),
      output: {
        parse: (t: string) => {
          const p = JSON.parse(t);
          if (!p.reply) throw new Error('no reply');
          return p;
        },
        retryInstruction: '必须输出 JSON 对象',
      },
    } as any);

    expect(r.parsed).toEqual({ reply: 'ok', newState: 'GREETING' });
    expect(llmClient.chatWithTools).toHaveBeenCalledTimes(2);
    const retryParams = llmClient.chatWithTools.mock.calls[1][0];
    expect(retryParams.tools).toEqual([]);
    expect(retryParams.temperature).toBe(0);
    const msgs = retryParams.messages;
    expect(msgs[msgs.length - 2]).toMatchObject({ role: 'assistant', content: '抱歉没查到呢' });
    expect(String(msgs[msgs.length - 1].content)).toContain('JSON');
  });

  it('args 非法 JSON → 喂原串给 executeTool（注册表 zod 自纠语义）', async () => {
    llmClient.chatWithToolsStream
      .mockReturnValueOnce(
        streamOf([
          {
            type: 'result',
            result: {
              content: null,
              toolCalls: [{ id: 'c1', name: 'query_x', arguments: '{"bad' }],
              reasoningContent: null,
              usage: null,
            },
          },
        ]),
      )
      .mockReturnValueOnce(
        streamOf([
          {
            type: 'result',
            result: { content: 'ok', toolCalls: [], reasoningContent: null, usage: null },
          },
        ]),
      );
    const executeTool = vi.fn().mockResolvedValue({ ok: true, content: 'x', result: {} });
    await runToolLoop({ ...baseOpts(llmClient), streaming: true, executeTool } as any);
    expect(executeTool).toHaveBeenCalledWith('query_x', '{"bad');
  });

  it('总时限耗尽（totalBudgetMs=0）→ throw 且不调 LLM', async () => {
    await expect(
      runToolLoop({ ...baseOpts(llmClient), clamp: { maxTurns: 3, totalBudgetMs: 0 } } as any),
    ).rejects.toThrow('总时限耗尽');
    expect(llmClient.chatWithTools).not.toHaveBeenCalled();
  });
});
