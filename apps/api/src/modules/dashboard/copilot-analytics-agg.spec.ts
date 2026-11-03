import { describe, expect, it, vi } from 'vitest';
import { computeCopilotAnalytics } from './copilot-analytics-agg';

// 固定 now = 2026-10-24T06:00:00Z（UTC+8 10-24 14:00）；days=7 → since = 10-17T06:00Z
const NOW = new Date('2026-10-24T06:00:00Z');

function makePrisma(events: any[], employees: any[] = []) {
  return {
    sendEvent: {
      // 模拟 Prisma where.sentAt.gte 过滤（真实查询由 DB 执行）
      findMany: vi
        .fn()
        .mockImplementation((args: any) =>
          Promise.resolve(
            events.filter((e) => !args?.where?.sentAt?.gte || e.sentAt >= args.where.sentAt.gte),
          ),
        ),
    },
    employee: { findMany: vi.fn().mockResolvedValue(employees) },
  };
}

describe('computeCopilotAnalytics', () => {
  it('空数据：summary 归零、趋势全量补零、各分组为空', async () => {
    const r = await computeCopilotAnalytics(makePrisma([]) as any, 7, NOW);

    expect(r.summary).toEqual({
      actions: 0,
      sent: 0,
      copied: 0,
      strongRate: 0,
      copyShare: 0,
      textActions: 0,
      textSent: 0,
      textStrongRate: 0,
      cardSent: 0,
      generated: 0,
      textPreciseRate: 0,
    });
    expect(r.trend).toHaveLength(8); // since 桶 10-17 → until 桶 10-24 连续 8 天
    expect(r.trend.every((t) => t.actions === 0)).toBe(true);
    expect(r.byMember).toEqual([]);
    expect(r.bySource).toEqual([]);
    expect(r.byCopilotStyle).toEqual([]);
  });

  it('来源分层口径：话术（COPILOT+TASK）与卡片分开算，卡片不计入话术分母', async () => {
    const events = [
      // AI 话术发送 → 桶 10-24（UTC 16:30 = UTC+8 次日 00:30 跨日边界）
      {
        memberUserId: 'm1',
        source: 'COPILOT',
        strategy: 'A_RATIONAL',
        adopted: true,
        sentAt: new Date('2026-10-23T16:30:00Z'),
      },
      // 复制（弱采纳，仅话术有）→ 桶 10-20
      {
        memberUserId: 'm1',
        source: 'COPILOT',
        strategy: null,
        adopted: false,
        sentAt: new Date('2026-10-20T02:00:00Z'),
      },
      // 任务话术发送 → 桶 10-18
      {
        memberUserId: 'm2',
        source: 'TASK',
        strategy: null,
        adopted: true,
        sentAt: new Date('2026-10-18T12:00:00Z'),
      },
      // 卡片只有发送 → 桶 10-19
      {
        memberUserId: 'm3',
        source: 'PRODUCT_CARD',
        strategy: null,
        adopted: true,
        sentAt: new Date('2026-10-19T03:00:00Z'),
      },
      {
        memberUserId: 'm3',
        source: 'COUPON_CARD',
        strategy: null,
        adopted: true,
        sentAt: new Date('2026-10-21T01:00:00Z'),
      },
      // 生成事件 ×4（msgType='generated'，adopted=false）：单列 generated，不进动作口径
      // COPILOT 生成 ×2（带 strategy）→ 桶 10-21 / 10-23；TASK 生成 ×2（无 strategy）→ 桶 10-22
      {
        memberUserId: 'm1',
        source: 'COPILOT',
        strategy: 'A_RATIONAL',
        adopted: false,
        msgType: 'generated',
        sentAt: new Date('2026-10-21T05:00:00Z'),
      },
      {
        memberUserId: 'm1',
        source: 'COPILOT',
        strategy: 'B_EMOTIONAL',
        adopted: false,
        msgType: 'generated',
        sentAt: new Date('2026-10-23T08:00:00Z'),
      },
      {
        memberUserId: 'm2',
        source: 'TASK',
        strategy: null,
        adopted: false,
        msgType: 'generated',
        sentAt: new Date('2026-10-22T06:00:00Z'),
      },
      {
        memberUserId: 'm2',
        source: 'TASK',
        strategy: null,
        adopted: false,
        msgType: 'generated',
        sentAt: new Date('2026-10-22T09:00:00Z'),
      },
      // 早于 since（10-17T06:00Z）→ 排除
      {
        memberUserId: 'm1',
        source: 'COPILOT',
        strategy: 'A_RATIONAL',
        adopted: true,
        sentAt: new Date('2026-10-16T00:00:00Z'),
      },
    ];
    const prisma = makePrisma(events);
    const r = await computeCopilotAnalytics(prisma as any, 7, NOW);

    // 总体：动作 5 = 发送 4 + 复制 1（生成事件不进动作口径）；话术：发送 2、动作 3、卡片 2、生成 4
    expect(r.summary).toEqual({
      actions: 5,
      sent: 4,
      copied: 1,
      strongRate: 4 / 5,
      copyShare: 1 / 5,
      textActions: 3,
      textSent: 2,
      textStrongRate: 2 / 3,
      cardSent: 2,
      generated: 4,
      textPreciseRate: 2 / 4,
    });
    // 查询窗口 = now - days 天
    expect(prisma.sendEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { sentAt: { gte: new Date(NOW.getTime() - 7 * 24 * 3_600_000) } },
      }),
    );
    // 纯卡片日：无比率陷阱——textStrongRate=0（无话术动作）、cardSent=1
    expect(r.trend.find((t) => t.day === '2026-10-19')).toMatchObject({
      actions: 1,
      sent: 1,
      cardSent: 1,
      textSent: 0,
      textActions: 0,
      strongRate: 1,
    });
    // 纯话术日：textStrongRate 口径成立
    expect(r.trend.find((t) => t.day === '2026-10-24')).toMatchObject({
      textSent: 1,
      textStrongRate: 1,
      cardSent: 0,
    });
    expect(r.trend.find((t) => t.day === '2026-10-20')).toMatchObject({ actions: 1, copied: 1 });
    expect(r.trend.find((t) => t.day === '2026-10-17')!.actions).toBe(0);
    // 纯生成日：generated 单列，动作口径全零、比率归零（无分母）
    expect(r.trend.find((t) => t.day === '2026-10-22')).toMatchObject({
      actions: 0,
      sent: 0,
      copied: 0,
      generated: 2,
      textPreciseRate: 0,
      textStrongRate: 0,
    });
    // 生成+发送混合日：桶 10-23 只有生成（动作口径零）；桶 10-24 生成 1 + 话术发送 1 → 精确比率 1
    expect(r.trend.find((t) => t.day === '2026-10-23')).toMatchObject({
      generated: 1,
      actions: 0,
    });
    // 有发送无生成的日子：精确比率 0（分母缺失），动作口径不受影响
    expect(r.trend.find((t) => t.day === '2026-10-24')).toMatchObject({
      generated: 0,
      textSent: 1,
      textPreciseRate: 0,
    });
  });

  it('bySource：null 归改版前桶；卡片行 strongRate 恒 1（前端不展示）', async () => {
    const events = [
      {
        memberUserId: 'm1',
        source: null,
        strategy: null,
        adopted: true,
        sentAt: new Date('2026-10-20T02:00:00Z'),
      },
      {
        memberUserId: 'm1',
        source: 'COPILOT',
        strategy: 'C_UPSELL',
        adopted: true,
        sentAt: new Date('2026-10-21T02:00:00Z'),
      },
      {
        memberUserId: 'm2',
        source: 'PRODUCT_CARD',
        strategy: null,
        adopted: true,
        sentAt: new Date('2026-10-22T02:00:00Z'),
      },
    ];
    const r = await computeCopilotAnalytics(makePrisma(events) as any, 7, NOW);

    expect(r.bySource).toHaveLength(3);
    expect(r.bySource[0]).toMatchObject({ source: null, actions: 1, strongRate: 1 });
    expect(r.bySource.find((s) => s.source === 'COPILOT')).toMatchObject({
      actions: 1,
      sent: 1,
      copied: 0,
    });
    expect(r.bySource.find((s) => s.source === 'PRODUCT_CARD')!.strongRate).toBe(1);
  });

  it('byCopilotStyle：仅统计 COPILOT 来源，TASK 话术不混入风格表', async () => {
    const events = [
      {
        memberUserId: 'm1',
        source: 'COPILOT',
        strategy: 'A_RATIONAL',
        adopted: true,
        sentAt: new Date('2026-10-20T02:00:00Z'),
      },
      {
        memberUserId: 'm1',
        source: 'COPILOT',
        strategy: null,
        adopted: false,
        sentAt: new Date('2026-10-21T02:00:00Z'),
      },
      // TASK 来源无 strategy，不应出现在风格表
      {
        memberUserId: 'm2',
        source: 'TASK',
        strategy: null,
        adopted: true,
        sentAt: new Date('2026-10-22T02:00:00Z'),
      },
    ];
    const r = await computeCopilotAnalytics(makePrisma(events) as any, 7, NOW);

    expect(r.byCopilotStyle).toHaveLength(2);
    expect(r.byCopilotStyle.find((s) => s.strategy === 'A_RATIONAL')).toMatchObject({
      actions: 1,
      sent: 1,
      strongRate: 1,
    });
    expect(r.byCopilotStyle.find((s) => s.strategy === null)).toMatchObject({
      actions: 1,
      copied: 1,
      strongRate: 0,
    });
  });

  it('按销售细分：卡片单列 cardSent，strongRate 走话术口径；姓名解析与回退', async () => {
    const events = [
      {
        memberUserId: 'm1',
        source: 'COPILOT',
        strategy: 'A_RATIONAL',
        adopted: true,
        sentAt: new Date('2026-10-20T02:00:00Z'),
      },
      {
        memberUserId: 'm1',
        source: 'COPILOT',
        strategy: null,
        adopted: false,
        sentAt: new Date('2026-10-21T02:00:00Z'),
      },
      // 生成事件 ×2：按销售细分单列 generated + 精确口径
      {
        memberUserId: 'm1',
        source: 'COPILOT',
        strategy: 'A_RATIONAL',
        adopted: false,
        msgType: 'generated',
        sentAt: new Date('2026-10-21T04:00:00Z'),
      },
      {
        memberUserId: 'm1',
        source: 'TASK',
        strategy: null,
        adopted: false,
        msgType: 'generated',
        sentAt: new Date('2026-10-22T04:00:00Z'),
      },
      // m2 只发卡片：话术口径比率 0，不污染
      {
        memberUserId: 'm2',
        source: 'COUPON_CARD',
        strategy: null,
        adopted: true,
        sentAt: new Date('2026-10-22T02:00:00Z'),
      },
    ];
    const r = await computeCopilotAnalytics(
      makePrisma(events, [{ wecomUserid: 'm1', name: '张三' }]) as any,
      7,
      NOW,
    );

    expect(r.byMember).toHaveLength(2);
    expect(r.byMember[0]).toMatchObject({
      memberUserId: 'm1',
      name: '张三',
      actions: 2, // 生成事件不进动作口径
      textSent: 1,
      copied: 1,
      cardSent: 0,
      textStrongRate: 0.5,
      generated: 2,
      textPreciseRate: 1 / 2,
    });
    expect(r.byMember[1]).toMatchObject({
      memberUserId: 'm2',
      name: 'm2', // 无 Employee 档案回退 userid
      actions: 1,
      cardSent: 1,
      textSent: 0,
      textStrongRate: 0,
      generated: 0,
    });
    // lastActiveAt = 该成员最近一次动作（含生成事件）
    expect(r.byMember[0].lastActiveAt).toBe('2026-10-22T04:00:00.000Z');
  });
});
