import { describe, expect, it, vi } from 'vitest';
import { TRPCError } from '@trpc/server';
import { dashboardRouter, assertRerunDateAllowed } from './dashboard.router';
import {
  StaffStoreHealthService,
  todayStrUtc8,
  yesterdayStrUtc8,
} from '../../staff/services/staff-store-health.service';
import { createCaller, createPrismaMock } from '../../../test/prisma-mock';

/**
 * 门店健康度 admin 路由（H3）单测：
 * - getStoreHealth：默认日期 = 昨日（UTC+8）、totalScore desc null 尾排序、summary 分档计数与平均分
 * - getStoreHealthTrend：days 缺省 30 / 上限 90（zod 拒绝）、窗口止于昨日、date 升序
 * - rerunStoreHealth：日期窗 [今日-7, 今日]（UTC+8）校验、委托 service.snapshotForDate、
 *   missingCount = 重跑后该日缺指标门店数；幂等（同键 upsert 覆盖）由
 *   staff-store-health.service.spec 的 snapshotForDate 用例保证，路由层验证重复补跑不报错
 * - 权限：permissionProcedure('insight','read') 通用中间件（无票 401 / 缺权限 403，三个 procedure 同权限）
 */

const INSIGHT_USER = { id: 'admin_1', permissions: ['insight:read'], roles: [] };

/** DB 行形状（storeExternalId 数值、computedAt Date）——listForAdminDate 前的 prisma 原始行 */
function dbRow(over: {
  storeExternalId: number;
  storeName: string;
  totalScore: number | null;
  grade?: string;
  date?: string;
  missingMetrics?: string[];
  dealerExternalId?: number | null;
}) {
  return {
    id: `snap_${over.storeExternalId}`,
    storeExternalId: over.storeExternalId,
    dealerExternalId: over.dealerExternalId ?? null,
    storeName: over.storeName,
    date: over.date ?? '2026-12-09',
    fiveScores: {},
    totalScore: over.totalScore,
    grade: over.grade ?? 'UNKNOWN',
    metrics: {},
    missingMetrics: over.missingMetrics ?? [],
    computedAt: new Date('2026-12-09T20:04:00.000Z'),
  };
}

/** 真实 service + mock prisma（读路径全链路：权限 → ctx.app.get → service → prisma） */
function makeCaller(opts: { user?: Record<string, unknown> | null; rows?: unknown[] } = {}) {
  const prisma = createPrismaMock(['storeHealthSnapshot']);
  prisma.storeHealthSnapshot.findMany.mockResolvedValue(opts.rows ?? []);
  const service = new StaffStoreHealthService(prisma, { get: vi.fn() } as never, {} as never);
  const { caller } = createCaller(dashboardRouter, {
    prisma,
    user: opts.user === undefined ? INSIGHT_USER : opts.user,
    app: { get: vi.fn(() => service) },
  });
  return { caller, prisma };
}

async function trpcCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return e instanceof TRPCError ? e.code : `not-TRPCError:${String(e)}`;
  }
  return 'no-error';
}

describe('getStoreHealth（单日全量 + 汇总）', () => {
  it('缺省日期 = 昨日（UTC+8，T+1 口径）', async () => {
    const { caller, prisma } = makeCaller();
    await caller.getStoreHealth({});
    expect(prisma.storeHealthSnapshot.findMany).toHaveBeenCalledWith({
      where: { date: yesterdayStrUtc8(new Date()) },
    });
  });

  it('显式日期直传；items 为契约视图形状（storeExternalId 字符串化、computedAt ISO 串）', async () => {
    const { caller, prisma } = makeCaller({
      rows: [dbRow({ storeExternalId: 88, storeName: '甲店', totalScore: 90, grade: 'GREEN' })],
    });
    const res = await caller.getStoreHealth({ date: '2026-12-01' });
    expect(prisma.storeHealthSnapshot.findMany).toHaveBeenCalledWith({
      where: { date: '2026-12-01' },
    });
    expect(res.dataDate).toBe('2026-12-01');
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({
      storeExternalId: '88',
      storeName: '甲店',
      totalScore: 90,
      grade: 'GREEN',
      computedAt: '2026-12-09T20:04:00.000Z',
    });
  });

  it('排序 totalScore desc、null 尾、同分按门店名（确定性次序）；summary 分档计数与平均分', async () => {
    const { caller } = makeCaller({
      rows: [
        dbRow({ storeExternalId: 2, storeName: '乙店', totalScore: 50.5, grade: 'YELLOW' }),
        dbRow({ storeExternalId: 3, storeName: '丙店', totalScore: null, grade: 'UNKNOWN' }),
        dbRow({ storeExternalId: 1, storeName: '甲店', totalScore: 90, grade: 'GREEN' }),
        dbRow({ storeExternalId: 4, storeName: 'B店', totalScore: 90, grade: 'GREEN' }),
        dbRow({ storeExternalId: 5, storeName: 'A店', totalScore: 90, grade: 'GREEN' }),
      ],
    });
    const res = await caller.getStoreHealth({});
    expect(res.items.map((i: { storeName: string }) => i.storeName)).toEqual([
      'A店',
      'B店',
      '甲店',
      '乙店',
      '丙店',
    ]);
    expect(res.summary).toEqual({
      storeCount: 5,
      green: 3,
      yellow: 1,
      red: 0,
      unknown: 1,
      avgScore: 80.1, // (90 + 90 + 90 + 50.5) / 4 保留 1 位
    });
  });

  it('该日无快照 → 空 items + avgScore null', async () => {
    const { caller } = makeCaller();
    const res = await caller.getStoreHealth({ date: '2026-12-01' });
    expect(res.items).toEqual([]);
    expect(res.summary).toEqual({
      storeCount: 0,
      green: 0,
      yellow: 0,
      red: 0,
      unknown: 0,
      avgScore: null,
    });
  });
});

describe('getStoreHealthTrend（单店序列）', () => {
  it('days 缺省 30：窗口 = 近 30 日止于昨日（升序不补缺日）', async () => {
    const { caller, prisma } = makeCaller();
    const res = await caller.getStoreHealthTrend({ storeExternalId: '88' });
    const arg = prisma.storeHealthSnapshot.findMany.mock.calls[0][0];
    expect(arg.where.storeExternalId).toBe(88);
    expect(arg.where.date.in).toHaveLength(30);
    expect(arg.where.date.in[29]).toBe(yesterdayStrUtc8(new Date()));
    expect(arg.orderBy).toEqual({ date: 'asc' });
    expect(res).toEqual([]);
  });

  it('days=90 全窗放行；days=91 / 0 / 非数字 storeExternalId zod 拒绝', async () => {
    const { caller, prisma } = makeCaller();
    await caller.getStoreHealthTrend({ storeExternalId: '88', days: 90 });
    expect(prisma.storeHealthSnapshot.findMany.mock.calls[0][0].where.date.in).toHaveLength(90);
    expect(await trpcCode(caller.getStoreHealthTrend({ storeExternalId: '88', days: 91 }))).toBe(
      'BAD_REQUEST',
    );
    expect(await trpcCode(caller.getStoreHealthTrend({ storeExternalId: '88', days: 0 }))).toBe(
      'BAD_REQUEST',
    );
    expect(await trpcCode(caller.getStoreHealthTrend({ storeExternalId: '8a' }))).toBe(
      'BAD_REQUEST',
    );
  });

  it('序列按 date 升序返回该店行（where 过滤在 prisma，见上例 storeExternalId 断言）', async () => {
    const { caller } = makeCaller({
      rows: [
        dbRow({ storeExternalId: 88, storeName: '甲店', totalScore: 60, date: '2026-12-08' }),
        dbRow({ storeExternalId: 88, storeName: '甲店', totalScore: 70, date: '2026-12-09' }),
      ],
    });
    const res = await caller.getStoreHealthTrend({ storeExternalId: '88' });
    expect(res.map((r: { date: string }) => r.date)).toEqual(['2026-12-08', '2026-12-09']);
    expect(res.every((r: { storeExternalId: unknown }) => r.storeExternalId === '88')).toBe(true);
  });
});

describe('rerunStoreHealth（幂等补跑）', () => {
  it('日期窗 [今日-7, 今日]（UTC+8）：两端放行，窗外拒绝', () => {
    const now = new Date('2026-12-10T12:00:00+08:00');
    expect(() => assertRerunDateAllowed(todayStrUtc8(now), now)).not.toThrow();
    expect(() => assertRerunDateAllowed('2026-12-03', now)).not.toThrow();
    expect(() => assertRerunDateAllowed('2026-12-02', now)).toThrow(TRPCError);
    expect(() => assertRerunDateAllowed('2026-12-11', now)).toThrow(TRPCError);
  });

  it('越窗/非法格式拒绝且不触发补跑', async () => {
    const snapshotForDate = vi.fn(async () => ({
      date: '2026-12-09',
      stores: 0,
      succeeded: 0,
      failed: 0,
      grades: {},
      missingTop: [],
    }));
    const { caller } = createCaller(dashboardRouter, {
      _extraModels: ['storeHealthSnapshot'],
      user: INSIGHT_USER,
      app: { get: vi.fn(() => ({ snapshotForDate })) },
    });
    expect(await trpcCode(caller.rerunStoreHealth({ date: '2020-01-01' }))).toBe('BAD_REQUEST');
    expect(await trpcCode(caller.rerunStoreHealth({ date: '2026/12/09' }))).toBe('BAD_REQUEST');
    expect(snapshotForDate).not.toHaveBeenCalled();
  });

  it('委托 service.snapshotForDate（口径单源），missingCount = 该日缺指标门店数', async () => {
    // 日期窗校验基于真实时钟：取今日（UTC+8）避免硬编码日期随时间过期
    const date = todayStrUtc8(new Date());
    const snapshotForDate = vi.fn(async () => ({
      date,
      stores: 5,
      succeeded: 5,
      failed: 0,
      grades: {},
      missingTop: [],
    }));
    const { caller, prisma } = createCaller(dashboardRouter, {
      _extraModels: ['storeHealthSnapshot'],
      user: INSIGHT_USER,
      app: { get: vi.fn(() => ({ snapshotForDate })) },
    });
    prisma.storeHealthSnapshot.findMany.mockResolvedValue([
      { missingMetrics: ['scanCount'] },
      { missingMetrics: [] },
      { missingMetrics: null }, // 脏形状不计入
      { missingMetrics: ['a', 'b'] },
    ]);
    const res = await caller.rerunStoreHealth({ date });
    expect(snapshotForDate).toHaveBeenCalledWith(date);
    expect(res).toEqual({ storeCount: 5, missingCount: 2 });
  });

  it('同日重复补跑两次均成功（幂等覆盖由 service upsert 保证）', async () => {
    const date = todayStrUtc8(new Date());
    const snapshotForDate = vi.fn(async () => ({
      date,
      stores: 3,
      succeeded: 3,
      failed: 0,
      grades: {},
      missingTop: [],
    }));
    const { caller, prisma } = createCaller(dashboardRouter, {
      _extraModels: ['storeHealthSnapshot'],
      user: INSIGHT_USER,
      app: { get: vi.fn(() => ({ snapshotForDate })) },
    });
    prisma.storeHealthSnapshot.findMany.mockResolvedValue([{ missingMetrics: [] }]);
    await expect(caller.rerunStoreHealth({ date })).resolves.toMatchObject({
      storeCount: 3,
    });
    await expect(caller.rerunStoreHealth({ date })).resolves.toMatchObject({
      storeCount: 3,
    });
    expect(snapshotForDate).toHaveBeenCalledTimes(2);
  });
});

describe('权限（permissionProcedure insight:read，三个 procedure 同权限）', () => {
  it('无登录 → UNAUTHORIZED；缺 insight:read → FORBIDDEN', async () => {
    const noAuth = makeCaller({ user: null }).caller;
    expect(await trpcCode(noAuth.getStoreHealth({}))).toBe('UNAUTHORIZED');

    const noPermission = makeCaller({
      user: { id: 'admin_2', permissions: ['order:read'], roles: [] },
    }).caller;
    expect(await trpcCode(noPermission.getStoreHealth({}))).toBe('FORBIDDEN');
    expect(await trpcCode(noPermission.getStoreHealthTrend({ storeExternalId: '88' }))).toBe(
      'FORBIDDEN',
    );
    expect(await trpcCode(noPermission.rerunStoreHealth({ date: '2026-12-09' }))).toBe('FORBIDDEN');
  });
});
