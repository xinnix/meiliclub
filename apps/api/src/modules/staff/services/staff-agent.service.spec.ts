import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffChatEvent } from '@meiliclub/shared';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { ToolRegistryService } from '../../agent-runtime/services/tool-registry.service';
import { StaffAgentService, StaffNotEnabledError } from './staff-agent.service';
import { buildStaffMonoTools } from '../tools/staff-mono.tools';
import type { MonoQueryPage } from './staff-mono-client.service';

/**
 * 员工端助手场景壳行为测试：录制 OpenAI 流式帧回放（mock fetch），
 * 验证事件编排（stage → tool → delta → 带附件 done）、预算 CAP、场景停用降级。
 */

const STAFF = {
  accountId: 'acct_1',
  staffExtId: 12,
  scope: 'STORE' as const,
  dealerId: 88,
  name: '张小丽',
  identities: [],
};

function frame(obj: unknown): string {
  return `data: ${JSON.stringify(obj)}\n\n`;
}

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
      choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: argsJson } }] } }],
    }),
    frame({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }),
  ];
}

function textFrames(text: string, usage = { prompt_tokens: 100, completion_tokens: 30 }) {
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

function transfersPage(): MonoQueryPage {
  return {
    page: 1,
    size: 10,
    total: 3,
    rows: Array.from({ length: 3 }, (_, i) => ({
      transferOrderNumber: `TR2026120${i}0001`,
      fromDealerName: '罗丽芬总部',
      toDealerName: '罗丽芬滨江银泰店',
      status: i === 0 ? 0 : 1,
      exceptionStatus: 0,
    })),
  };
}

describe('StaffAgentService', () => {
  let service: StaffAgentService;
  let fetchMock: ReturnType<typeof vi.fn>;
  const events: StaffChatEvent[] = [];

  function setup(opts: { resolved?: Record<string, unknown>; page?: MonoQueryPage } = {}) {
    const registry = new ToolRegistryService();
    registry.register(
      buildStaffMonoTools({
        query: vi.fn().mockResolvedValue(opts.page ?? transfersPage()),
      } as any),
    );
    const agentResolver = {
      resolve: vi.fn().mockResolvedValue(
        opts.resolved ?? {
          enabled: true,
          apiUrl: 'https://api.x.com/v1',
          apiKey: 'sk-1',
          model: 'deepseek-chat',
          temperature: null,
          personaPrompt: '称呼用户为「老板」',
        },
      ),
    } as any;
    service = new StaffAgentService(
      agentResolver,
      registry,
      new LlmClientService({ get: () => undefined } as any),
    );
    events.length = 0;
  }

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('流式编排：stage → tool_start/tool_end → delta → done(带 list 卡 + 去收货管理动作)', async () => {
    setup();
    fetchMock
      .mockResolvedValueOnce(sseResponse(toolCallFrames('query_transfers', '{}')))
      .mockResolvedValueOnce(sseResponse(textFrames('最近有 1 张在途单')));

    await service.chatStream(
      [{ role: 'user', content: '最近有哪些在途单' }],
      STAFF,
      new AbortController().signal,
      (e) => events.push(e),
    );

    const types = events.map((e) => e.type);
    expect(types).toEqual(['stage', 'tool_start', 'tool_end', 'delta', 'done']);
    expect(events[0]).toMatchObject({ type: 'stage', text: '正在查询数据…' });
    const done = events.find((e) => e.type === 'done') as any;
    expect(done.attachments).toHaveLength(1);
    expect(done.attachments[0].type).toBe('list');
    expect(done.attachments[0].rows[0][0]).toMatch(/^TR2026/);
    expect(done.actions).toEqual([{ key: 'go_receive_list', label: '去收货管理' }]);
    expect(done.usage).toEqual({ inputTokens: 100, outputTokens: 30 });
    // 工具出参回喂模型时是裁剪后的 JSON
    const toolMsg = JSON.parse(fetchMock.mock.calls[1][1].body).messages.find(
      (m: any) => m.role === 'tool',
    );
    expect(JSON.parse(toolMsg.content).summary).toContain('在途');
  });

  it('system prompt：小芬全能力骨架 + 5 角色口吻 + persona 叠加段', async () => {
    setup();
    fetchMock.mockResolvedValueOnce(sseResponse(textFrames('ok')));
    await service.chatStream(
      [{ role: 'user', content: 'q' }],
      STAFF,
      new AbortController().signal,
      (e) => events.push(e),
    );
    const sys = JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content as string;
    expect(sys).toContain('员工端 AI 工作助手「小芬」');
    expect(sys).not.toContain('控制在 200 字以内');
    for (const tool of [
      'query_inventory',
      'query_transfers',
      'search_customers',
      'get_customer',
      'query_customer_activity',
      'save_memory',
      'create_tasks',
      'urge_task',
      'reschedule_task',
      'draft_performance',
      'query_store_health',
    ]) {
      expect(sys).toContain(tool);
    }
    expect(sys).toContain('门店店长');
    expect(sys).toContain('## 人设与语气（运营配置，优先遵守）');
    expect(sys).toContain('称呼用户为「老板」');

    // 美导 vs 美容师口吻区分
    fetchMock.mockResolvedValueOnce(sseResponse(textFrames('ok')));
    await service.chatStream(
      [{ role: 'user', content: 'q' }],
      { ...STAFF, scope: 'SELF', identities: ['guide'] },
      new AbortController().signal,
      (e) => events.push(e),
    );
    const guideSys = JSON.parse(fetchMock.mock.calls[1][1].body).messages[0].content as string;
    expect(guideSys).toContain('美导');

    fetchMock.mockResolvedValueOnce(sseResponse(textFrames('ok')));
    await service.chatStream(
      [{ role: 'user', content: 'q' }],
      { ...STAFF, scope: 'SELF', identities: ['expert'] },
      new AbortController().signal,
      (e) => events.push(e),
    );
    const expertSys = JSON.parse(fetchMock.mock.calls[2][1].body).messages[0].content as string;
    expect(expertSys).toContain('门店美容师');
  });

  it('多工具卡片合并（不覆盖，最多 3 张）+ 扩充跳转动作去重（最多 2 条）', async () => {
    const registry = new ToolRegistryService();
    const { z } = await import('zod');
    registry.register([
      {
        name: 'query_inventory',
        label: '查库存',
        platform: 'itemcode',
        description: 'inv',
        inputSchema: z.object({}),
        execute: async () => ({
          summary: '库存紧',
          cards: [
            { type: 'list', title: '低库存1', rows: [['产品A', '2 件']] },
            { type: 'list', title: '低库存2', rows: [['产品B', '1 件']] },
          ],
        }),
      },
      {
        name: 'query_transfers',
        label: '查流转单',
        platform: 'itemcode',
        description: 'tr',
        inputSchema: z.object({}),
        execute: async () => ({
          summary: '在途',
          cards: [
            { type: 'list', title: '流转单1', rows: [['TR1', '在途']] },
            { type: 'list', title: '流转单2（应截断）', rows: [['TR2', '在途']] },
          ],
        }),
      },
      {
        name: 'search_customers',
        label: '搜顾客',
        platform: 'meiliclub',
        description: 'sc',
        inputSchema: z.object({}),
        execute: async () => ({ summary: '命中 1 位' }),
      },
      {
        name: 'get_customer',
        label: '查顾客',
        platform: 'meiliclub',
        description: 'gc',
        inputSchema: z.object({}),
        execute: async () => ({ summary: '顾客详情' }),
      },
      {
        name: 'query_store_health',
        label: '门店健康度',
        platform: 'meiliclub',
        description: 'sh',
        inputSchema: z.object({}),
        execute: async () => ({ summary: '绿档' }),
      },
    ]);
    const agentResolver = {
      resolve: vi.fn().mockResolvedValue({
        enabled: true,
        apiUrl: 'https://api.x.com/v1',
        apiKey: 'sk-1',
        model: 'deepseek-chat',
        temperature: null,
      }),
    } as any;
    service = new StaffAgentService(
      agentResolver,
      registry,
      new LlmClientService({ get: () => undefined } as any),
    );
    events.length = 0;

    fetchMock
      .mockResolvedValueOnce(sseResponse(toolCallFrames('query_inventory', '{}')))
      .mockResolvedValueOnce(sseResponse(toolCallFrames('query_transfers', '{}')))
      .mockResolvedValueOnce(sseResponse(toolCallFrames('search_customers', '{}')))
      .mockResolvedValueOnce(sseResponse(toolCallFrames('get_customer', '{}')))
      .mockResolvedValueOnce(sseResponse(textFrames('汇总完毕')));

    await service.chatStream(
      [{ role: 'user', content: '查库存和在途单并查顾客' }],
      STAFF,
      new AbortController().signal,
      (e) => events.push(e),
    );
    const done = events.find((e) => e.type === 'done') as any;
    // 合并 query_inventory(2张) + query_transfers(2张) → 保留前 3 张，不被后者覆盖
    expect(done.attachments.map((c: any) => c.title)).toEqual(['低库存1', '低库存2', '流转单1']);
    // query_transfers → go_receive_list; search_customers + get_customer 去重为 1 条 go_customers
    expect(done.actions).toEqual([
      { key: 'go_receive_list', label: '去收货管理' },
      { key: 'go_customers', label: '查看顾客列表' },
    ]);

    // 校验其他新动作映射（query_store_health / draft_performance / tasks）及 2 条上限
    const registry2 = new ToolRegistryService();
    registry2.register([
      {
        name: 'query_store_health',
        label: '门店健康度',
        platform: 'meiliclub',
        description: 'sh',
        inputSchema: z.object({}),
        execute: async () => ({ summary: '绿档' }),
      },
      {
        name: 'create_tasks',
        label: '建任务',
        platform: 'meiliclub',
        description: 'ct',
        inputSchema: z.object({}),
        execute: async () => ({ summary: '已建任务' }),
      },
      {
        name: 'draft_performance',
        label: '业绩口述草稿',
        platform: 'meiliclub',
        description: 'dp',
        inputSchema: z.object({}),
        execute: async () => ({ summary: '草稿已出' }),
      },
    ]);
    const service2 = new StaffAgentService(
      agentResolver,
      registry2,
      new LlmClientService({ get: () => undefined } as any),
    );
    const events2: StaffChatEvent[] = [];
    fetchMock
      .mockResolvedValueOnce(sseResponse(toolCallFrames('query_store_health', '{}')))
      .mockResolvedValueOnce(sseResponse(toolCallFrames('create_tasks', '{}')))
      .mockResolvedValueOnce(sseResponse(toolCallFrames('draft_performance', '{}')))
      .mockResolvedValueOnce(sseResponse(textFrames('都处理好了')));

    await service2.chatStream(
      [{ role: 'user', content: '查健康度建任务写草稿' }],
      STAFF,
      new AbortController().signal,
      (e) => events2.push(e),
    );
    const done2 = events2.find((e) => e.type === 'done') as any;
    expect(done2.actions).toEqual([
      { key: 'go_store_health', label: '查看门店健康度' },
      { key: 'go_tasks', label: '查看任务列表' },
    ]);
  });

  it('场景停用 → error 事件「AI 助手未启用」，不打 LLM', async () => {
    setup({ resolved: { enabled: false, apiUrl: null, apiKey: null, model: null } });
    await service.chatStream(
      [{ role: 'user', content: 'q' }],
      STAFF,
      new AbortController().signal,
      (e) => events.push(e),
    );
    expect(events.map((e) => e.type)).toEqual(['stage', 'error']);
    expect((events[1] as any).message).toContain('AI 助手未启用');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('每轮都调工具 → CAP 5 轮耗尽 → error 事件「缩小问题再试」', async () => {
    setup();
    fetchMock.mockImplementation(async () => sseResponse(toolCallFrames('query_inventory', '{}')));
    await service.chatStream(
      [{ role: 'user', content: 'q' }],
      STAFF,
      new AbortController().signal,
      (e) => events.push(e),
    );
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(events[events.length - 1]).toMatchObject({
      type: 'error',
      message: '这次没能查完，请缩小问题再试',
    });
  });

  it('历史超限（>20 条）→ 拒绝且不打 LLM', async () => {
    setup();
    const history = Array.from({ length: 21 }, (_, i) => ({
      role: 'user' as const,
      content: `m${i}`,
    }));
    await expect(
      service.chatStream(history, STAFF, new AbortController().signal, (e) => events.push(e)),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('同步端点：一问一答返回 reply + attachments + actions', async () => {
    setup();
    // 非流式路径走 chatWithTools，响应是普通 JSON（非 SSE 帧）
    const jsonToolCall = {
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: { name: 'query_transfers', arguments: '{}' },
                },
              ],
            },
          },
        ],
      }),
    };
    const jsonText = {
      ok: true,
      json: async () => ({ choices: [{ message: { content: '同步回复' } }] }),
    };
    fetchMock.mockResolvedValueOnce(jsonToolCall).mockResolvedValueOnce(jsonText);
    const result = await service.chatSync([{ role: 'user', content: '在途单' }], STAFF);
    expect(result.reply).toBe('同步回复');
    expect(result.attachments?.[0].type).toBe('list');
    expect(result.actions).toEqual([{ key: 'go_receive_list', label: '去收货管理' }]);
  });

  it('StaffNotEnabledError 可被 instanceof 识别（controller 转换依赖它）', () => {
    const err = new StaffNotEnabledError('x');
    expect(err instanceof StaffNotEnabledError).toBe(true);
    expect(err.name).toBe('StaffNotEnabledError');
  });

  it('入参 schema 形状守恒（zod 纯声明式，注册表可派生 JSON Schema）', () => {
    const registry = new ToolRegistryService();
    registry.register(buildStaffMonoTools({ query: vi.fn() } as any));
    const specs = registry.toToolSpecs();
    expect(specs).toHaveLength(2);
    for (const s of specs) {
      expect(s.function.parameters).toBeTruthy();
    }
  });
});
