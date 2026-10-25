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
  it('空数据：summary 归零、趋势全量补零、byMember 为空', async () => {
    const r = await computeCopilotAnalytics(makePrisma([]) as any, 7, NOW);

    expect(r.summary).toEqual({ actions: 0, sent: 0, copied: 0, strongRate: 0, copyShare: 0 });
    expect(r.trend).toHaveLength(8); // since 桶 10-17 → until 桶 10-24 连续 8 天
    expect(r.trend.every((t) => t.actions === 0)).toBe(true);
    expect(r.byMember).toEqual([]);
    expect(r.byStrategy).toEqual([]);
  });

  it('动作口径汇总 + UTC+8 日分桶 + 窗口外事件排除', async () => {
    const events = [
      // UTC 16:30 = UTC+8 次日 00:30 → 桶 10-24（跨日边界）
      {
        memberUserId: 'm1',
        strategy: 'A_RATIONAL',
        adopted: true,
        sentAt: new Date('2026-10-23T16:30:00Z'),
      },
      // 复制（弱采纳）→ 桶 10-20
      {
        memberUserId: 'm1',
        strategy: null,
        adopted: false,
        sentAt: new Date('2026-10-20T02:00:00Z'),
      },
      // → 桶 10-18
      {
        memberUserId: 'm2',
        strategy: 'B_EMOTIONAL',
        adopted: true,
        sentAt: new Date('2026-10-18T12:00:00Z'),
      },
      // 早于 since（10-17T06:00Z）→ 排除
      {
        memberUserId: 'm1',
        strategy: 'A_RATIONAL',
        adopted: true,
        sentAt: new Date('2026-10-16T00:00:00Z'),
      },
    ];
    const prisma = makePrisma(events);
    const r = await computeCopilotAnalytics(prisma as any, 7, NOW);

    expect(r.summary).toEqual({
      actions: 3,
      sent: 2,
      copied: 1,
      strongRate: 2 / 3,
      copyShare: 1 / 3,
    });
    // 查询窗口 = now - days 天
    expect(prisma.sendEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { sentAt: { gte: new Date(NOW.getTime() - 7 * 24 * 3_600_000) } },
      }),
    );
    const d24 = r.trend.find((t) => t.day === '2026-10-24')!;
    expect(d24).toMatchObject({ actions: 1, sent: 1, copied: 0 });
    expect(r.trend.find((t) => t.day === '2026-10-20')).toMatchObject({ actions: 1, copied: 1 });
    expect(r.trend.find((t) => t.day === '2026-10-18')).toMatchObject({ actions: 1, sent: 1 });
    expect(r.trend.find((t) => t.day === '2026-10-17')!.actions).toBe(0);
  });

  it('按销售细分：Employee 姓名解析、无档案回退 userid、按动作数降序', async () => {
    const events = [
      {
        memberUserId: 'm1',
        strategy: 'A_RATIONAL',
        adopted: true,
        sentAt: new Date('2026-10-20T02:00:00Z'),
      },
      {
        memberUserId: 'm1',
        strategy: null,
        adopted: false,
        sentAt: new Date('2026-10-21T02:00:00Z'),
      },
      {
        memberUserId: 'm2',
        strategy: 'B_EMOTIONAL',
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
      actions: 2,
      sent: 1,
      copied: 1,
    });
    expect(r.byMember[1]).toMatchObject({ memberUserId: 'm2', name: 'm2', actions: 1 });
    // lastActiveAt = 该成员最近一次动作
    expect(r.byMember[0].lastActiveAt).toBe('2026-10-21T02:00:00.000Z');
  });

  it('strategy null 归未识别桶（strategy=null 输出）；byStrategy 按动作数降序', async () => {
    const events = [
      {
        memberUserId: 'm1',
        strategy: null,
        adopted: true,
        sentAt: new Date('2026-10-20T02:00:00Z'),
      },
      {
        memberUserId: 'm1',
        strategy: null,
        adopted: false,
        sentAt: new Date('2026-10-21T02:00:00Z'),
      },
      {
        memberUserId: 'm2',
        strategy: 'C_UPSELL',
        adopted: true,
        sentAt: new Date('2026-10-22T02:00:00Z'),
      },
    ];
    const r = await computeCopilotAnalytics(makePrisma(events) as any, 7, NOW);

    expect(r.byStrategy).toHaveLength(2);
    expect(r.byStrategy[0]).toMatchObject({ strategy: null, actions: 2, strongRate: 0.5 });
    expect(r.byStrategy[1]).toMatchObject({ strategy: 'C_UPSELL', actions: 1 });
  });
});
