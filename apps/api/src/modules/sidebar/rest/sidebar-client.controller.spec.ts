import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { SidebarClientController } from './sidebar-client.controller';
import type { CopilotEvent } from '../services/copilot-generate.service';

/**
 * 侧边栏 REST 边缘契约（只覆盖本次改动命中的两端）：
 * ① /intent 响应形状 —— 曾经直接透传 service 的 { analysis, ... } 嵌套，
 *    而前端按扁平 { category, psychology } 读 ⇒ psychology 恒为 undefined，
 *    结论引擎的心理三条规则在真实后端上从未生效。这里钉住扁平契约防回归。
 * ② /assist 入参校验与 SSE 事件写出。
 */
const ANALYSIS = {
  category: 'SAFETY_CONCERN',
  psychology: { anxiety: 0.55, priceSensitivity: 0.3, trust: 0.6 },
};
const GEN = `gen_${'b'.repeat(16)}`;

function makeController(copilotGenerateService: any, sendEventService?: any) {
  // 构造器用到第 3 个依赖（copilotGenerateService）与第 4 个（sendEventService：SSE 收尾落生成事件），其余传 null
  return new SidebarClientController(
    null as any,
    null as any,
    copilotGenerateService,
    sendEventService ?? {
      recordGeneration: vi.fn(async (_input: unknown, _member: unknown) => ({})),
    },
    null as any,
    null as any,
    null as any,
    null as any,
    null as any,
    null as any,
    null as any,
  );
}

function fakeRes() {
  const chunks: string[] = [];
  return {
    chunks,
    setHeader: () => {},
    flushHeaders: () => {},
    write: (s: string) => chunks.push(s),
    end: () => {},
  } as any;
}

const fakeReq = () => ({ on: () => {} }) as any;
const member = { userId: 'u', corpId: 'c' };

describe('SidebarClientController.analyzeIntent 响应形状', () => {
  it('摊平成 {category, psychology, generationId, cached}（前端类型与 dev mock 同形）', async () => {
    const controller = makeController({
      analyzeIntent: async () => ({ analysis: ANALYSIS, generationId: GEN, cached: false }),
    });

    const r = await controller.analyzeIntent({ externalUserId: 'wm_x' }, member);

    expect(r).toEqual({ ...ANALYSIS, generationId: GEN, cached: false });
    expect((r as any).analysis).toBeUndefined();
  });

  it('缺 externalUserId ⇒ 400，不打到 service', async () => {
    const spy = vi.fn();
    const controller = makeController({ analyzeIntent: spy });

    await expect(controller.analyzeIntent({}, member)).rejects.toThrow(BadRequestException);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('SidebarClientController.streamAssist', () => {
  it('缺 gear / 非法 gear / gear 与 strategy 不一致 ⇒ 400 且不写 SSE 头', async () => {
    const service = { streamAssist: vi.fn() };
    const controller = makeController(service);
    const res = fakeRes();

    await expect(
      controller.streamAssist({ externalUserId: 'wm_x' }, member, fakeReq(), res),
    ).rejects.toThrow(/gear/);
    await expect(
      controller.streamAssist({ externalUserId: 'wm_x', gear: 'NOPE' }, member, fakeReq(), res),
    ).rejects.toThrow(/gear/);
    await expect(
      controller.streamAssist(
        { externalUserId: 'wm_x', gear: 'CLARIFY', strategy: 'C_UPSELL' },
        member,
        fakeReq(),
        res,
      ),
    ).rejects.toThrow(/不一致/);

    expect(service.streamAssist).not.toHaveBeenCalled();
    expect(res.chunks).toHaveLength(0);
  });

  it('gear 决定归因 strategy（前端不传 strategy 也自洽），事件逐条写成 SSE data 帧', async () => {
    const events: CopilotEvent[] = [
      {
        type: 'intent',
        category: 'SAFETY_CONCERN',
        psychology: ANALYSIS.psychology,
        generationId: GEN,
      },
      { type: 'stage', stage: 'retrieving' },
      { type: 'brief', delta: '她卡在安全顾虑。' },
      { type: 'strategy', strategy: 'A_RATIONAL', delta: '姐，成分表我发您' },
      { type: 'done', generationId: GEN, references: [] },
    ];
    const service = {
      streamAssist: vi.fn(async function* () {
        for (const e of events) yield e;
      }),
    };
    const sendEvent = { recordGeneration: vi.fn(async () => ({})) };
    const controller = makeController(service, sendEvent);
    const res = fakeRes();

    await controller.streamAssist(
      { externalUserId: 'wm_x', gear: 'CLARIFY', pastedConversation: '客户：孕妇能用吗' },
      member,
      fakeReq(),
      res,
    );

    // CLARIFY → A_RATIONAL（档位与归因同表，前端漏传 strategy 也不会相背）
    const args = service.streamAssist.mock.calls[0] as any[];
    expect(args[0]).toBe('wm_x');
    expect(args[2]).toBe('A_RATIONAL');
    expect(args[4]).toEqual({ gear: 'CLARIFY', pastedConversation: '客户：孕妇能用吗' });

    const frames = res.chunks.map((c) => JSON.parse(c.replace(/^data: /, '').trim()));
    expect(frames).toEqual(events);
    expect(res.chunks.every((c) => c.startsWith('data: ') && c.endsWith('\n\n'))).toBe(true);

    // 流收尾落 COPILOT 生成事件（精确口径分子数据源）
    expect(sendEvent.recordGeneration).toHaveBeenCalledTimes(1);
    const genArgs = sendEvent.recordGeneration.mock.calls[0] as unknown[];
    expect(genArgs[0]).toMatchObject({
      externalUserId: 'wm_x',
      source: 'COPILOT',
      strategy: 'A_RATIONAL',
      generationId: GEN,
    });
  });

  it('service 抛错 ⇒ 写一条 error 帧后收尾，不裸抛（SSE 已开始流式，HTTP 状态已发出）', async () => {
    const service = {
      streamAssist: async function* () {
        yield { type: 'stage', stage: 'retrieving' } as CopilotEvent;
        throw new Error('LLM 未配置');
      },
    };
    const controller = makeController(service);
    const res = fakeRes();

    await controller.streamAssist(
      { externalUserId: 'wm_x', gear: 'STEADY' },
      member,
      fakeReq(),
      res,
    );

    const last = JSON.parse(res.chunks[res.chunks.length - 1].replace(/^data: /, '').trim());
    expect(last).toEqual({ type: 'error', message: 'LLM 未配置' });
  });
});
