import { describe, expect, it, vi } from 'vitest';
import {
  PipelineAssistantService,
  buildAssistantMessages,
  stripCodeFence,
} from './pipeline-assistant.service';
import { KfPipelineDocSchema, KF_DEFAULT_PIPELINE_STEPS } from '@wesale/shared';

/**
 * 管线编辑 AI 助手（B6）：校验-修复循环 / 场景停用拒绝 / 代码围栏剥离 / prompt 组装。
 * LLM 只产配置不执行——本服务不触碰 AgentPipeline 表（无 prisma 依赖即证明）。
 */

function makeService(chatJsonImpl: (payload: any) => Promise<string>) {
  const agentResolver: any = {
    resolve: vi.fn().mockResolvedValue({
      enabled: true,
      apiUrl: 'http://llm',
      apiKey: 'key',
      model: 'm',
      temperature: 0.2,
      thinkingParam: undefined,
    }),
  };
  const llmClient: any = {
    isConfigured: vi.fn().mockReturnValue(true),
    chatJson: vi.fn(chatJsonImpl),
  };
  const registry: any = {
    list: vi.fn().mockReturnValue([{ name: 'query_my_orders', label: 'x', description: '查订单' }]),
  };
  const service = new PipelineAssistantService(agentResolver, llmClient);
  return { service, agentResolver, llmClient, registry };
}

const VALID_OUTPUT = JSON.stringify({
  steps: KF_DEFAULT_PIPELINE_STEPS,
  notes: ['使用默认编排'],
});

describe('PipelineAssistantService', () => {
  it('首摇即合法 → 直接返回 steps + notes，只调一次 LLM', async () => {
    const { service, llmClient, registry } = makeService(async () => VALID_OUTPUT);
    const out = await service.composeSteps({ request: '生成默认管线' }, registry);
    expect(KfPipelineDocSchema.safeParse({ steps: out.steps }).success).toBe(true);
    expect(out.notes).toEqual(['使用默认编排']);
    expect(llmClient.chatJson).toHaveBeenCalledTimes(1);
  });

  it('首摇非法 → 第二轮 messages 末尾含 zod issue 文案 → 修复成功', async () => {
    let call = 0;
    const { service, llmClient, registry } = makeService(async ({ messages }: any) => {
      call += 1;
      if (call === 1) {
        return JSON.stringify({ steps: [{ type: 'generate' }], notes: [] }); // 缺 deliverReply/persistTurn
      }
      const last = messages[messages.length - 1].content as string;
      expect(last).toContain('未通过结构校验');
      return VALID_OUTPUT;
    });
    const out = await service.composeSteps({ request: 'x' }, registry);
    expect(out.steps).toBeTruthy();
    expect(llmClient.chatJson).toHaveBeenCalledTimes(2);
  });

  it('连续 3 次非法 → 报错并带最后校验错误', async () => {
    const { service, registry } = makeService(async () =>
      JSON.stringify({ steps: [{ type: 'bogus' }] }),
    );
    await expect(service.composeSteps({ request: 'x' }, registry)).rejects.toThrow(
      /连续 3 次未生成合法管线结构/,
    );
  });

  it('代码围栏 JSON 可剥离解析', async () => {
    const { service, registry } = makeService(async () => '```json\n' + VALID_OUTPUT + '\n```');
    const out = await service.composeSteps({ request: 'x' }, registry);
    expect(out.steps).toBeTruthy();
  });

  it('场景停用 → 可操作报错；LLM 未配置 → 可操作报错', async () => {
    const s = makeService(async () => VALID_OUTPUT);
    (s.agentResolver.resolve as any).mockResolvedValue({ enabled: false });
    await expect(s.service.composeSteps({ request: 'x' }, s.registry)).rejects.toThrow(
      /pipeline_assistant/,
    );

    const s2 = makeService(async () => VALID_OUTPUT);
    (s2.llmClient.isConfigured as any).mockReturnValue(false);
    await expect(s2.service.composeSteps({ request: 'x' }, s2.registry)).rejects.toThrow(
      /LLM 未配置/,
    );
  });
});

describe('buildAssistantMessages / stripCodeFence', () => {
  it('prompt 含步骤表/不变式/工具清单/默认示例；修改模式含当前管线', () => {
    const msgs = buildAssistantMessages(
      '帮我加 queryFix',
      { steps: [{ type: 'intent' }] as never },
      '- query_my_orders：查订单',
    );
    expect(msgs[0].role).toBe('system');
    expect(msgs[0].content).toContain('toolCall');
    expect(msgs[0].content).toContain('恰好出现 1 次');
    expect(msgs[0].content).toContain('query_my_orders');
    expect(msgs[0].content).toContain('toolLoopFirst'); // 默认管线示例已注入
    expect(msgs[0].content).toContain('当前管线');
    expect(msgs[1]).toEqual({ role: 'user', content: '帮我加 queryFix' });
  });

  it('stripCodeFence：有围栏剥围栏，无围栏原样', () => {
    expect(stripCodeFence('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(stripCodeFence('{"a":1}')).toBe('{"a":1}');
  });
});
