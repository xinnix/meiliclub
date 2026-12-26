import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { buildStaffMonoTools } from './staff-mono.tools';
import { buildStaffTaskTools } from './staff-task.tools';
import { buildStaffCustomerTools } from './staff-customer.tools';
import { buildStaffPerformanceTools } from './staff-performance.tools';
import { buildStaffStoreHealthTools } from './staff-store-health.tools';
import type { StoreHealthSnapshot } from '@meiliclub/shared';
import { ForbiddenBusinessException } from '../../../core/exceptions';
import type { StaffStoreHealthService } from '../services/staff-store-health.service';

/**
 * query_store_health 工具（H4 只读问数）钉五条底线：
 * - 范围四形态：HQ=全部 / DEALER=辖区（service 过滤，工具不重复判定）/
 *   STORE·SELF=锁本店 / 越权（STORE·SELF 指定他店、DEALER 查辖区外）礼貌拒答不断流；
 * - date 缺省昨日（UTC+8）由 service 解析，工具透传 undefined；days 限 1-30；
 * - 空快照 → 明确提示每日 04:00 出昨日数据（T+1）；
 * - 数字全部工具侧算好（summary/window/元字符串），模型不算数；
 * - seed staff_chat tools.allow 必挂新工具（M4-A 教训：注册≠挂载）。
 */

const HQ_CTX = {
  adminId: 'acct_hq',
  staffExtId: 2,
  staffScope: 'HQ' as const,
  staffDealerId: 1,
  staffName: '总部运营',
  staffIdentities: [] as Array<'guide' | 'expert'>,
};

const SELF_CTX = {
  ...HQ_CTX,
  adminId: 'acct_self',
  staffExtId: 12,
  staffScope: 'SELF' as const,
  staffDealerId: 88,
  staffName: '美容师小美',
  staffIdentities: ['expert' as const],
};

const STORE_CTX = {
  ...HQ_CTX,
  adminId: 'acct_store',
  staffExtId: 13,
  staffScope: 'STORE' as const,
  staffDealerId: 88,
  staffName: '店长小林',
  staffIdentities: [] as Array<'guide' | 'expert'>,
};

const GUIDE_CTX = {
  ...HQ_CTX,
  adminId: 'acct_guide',
  staffExtId: 14,
  staffScope: 'SELF' as const,
  staffDealerId: 8,
  staffName: '美导王芳',
  staffIdentities: ['guide' as const],
};

const DEALER_CTX = { ...HQ_CTX, staffScope: 'DEALER' as const, staffDealerId: 8 };

function snap(
  storeExternalId: string,
  storeName: string,
  overrides: Partial<StoreHealthSnapshot> = {},
): StoreHealthSnapshot {
  return {
    dealerExternalId: '8',
    storeExternalId,
    storeName,
    date: '2026-12-09',
    fiveScores: { acquisition: 60, visit: 70, performance: 80, team: 50, customer: 90 },
    totalScore: 70,
    grade: 'YELLOW',
    metrics: {
      attributedRevenueFen: { value: 3_500_000, prevValue: 2_800_000 },
      scanCount: { value: 6, prevValue: 4 },
      performanceAmountFen: null,
    },
    missingMetrics: ['performanceAmountFen'],
    computedAt: '2026-12-10T04:00:00.000Z',
    ...overrides,
  };
}

function buildTools(items: StoreHealthSnapshot[] | Error, dataDate = '2026-12-09') {
  const listForStaff =
    items instanceof Error
      ? vi.fn(async () => {
          throw items;
        })
      : vi.fn(async () => ({ scope: 'HQ' as const, dataDate, items }));
  const storeHealth = { listForStaff } as unknown as StaffStoreHealthService;
  const tools = buildStaffStoreHealthTools(storeHealth);
  return { tool: tools[0], listForStaff };
}

describe('staff-store-health.tools', () => {
  it('注册 query_store_health；inputSchema 无范围参数（storeExternalId 只是目标线索）', () => {
    const { tool } = buildTools([]);
    expect(tool.name).toBe('query_store_health');
    const json = JSON.stringify((tool.inputSchema as { _def: unknown })._def);
    for (const banned of ['staffExtId', 'staffScope', 'dealerId', 'staffAccountId', 'storeId']) {
      expect(json).not.toContain(banned);
    }
    // days 限 1-30；date 须 YYYY-MM-DD；storeExternalId 须正整数
    const schema = tool.inputSchema as {
      safeParse: (v: unknown) => { success: boolean };
    };
    expect(schema.safeParse({ days: 31 }).success).toBe(false);
    expect(schema.safeParse({ days: 0 }).success).toBe(false);
    expect(schema.safeParse({ date: '2026/12/09' }).success).toBe(false);
    expect(schema.safeParse({ storeExternalId: -1 }).success).toBe(false);
    expect(schema.safeParse({ date: '2026-12-09', days: 7, storeExternalId: 88 }).success).toBe(
      true,
    );
  });

  it('HQ 形态：不传 date/days → service 收到 date undefined + days 1（昨日由 service 解析）；多店按分低→高', async () => {
    const { tool, listForStaff } = buildTools([
      snap('88', '银泰店', { totalScore: 82, grade: 'GREEN' }),
      snap('89', '滨江店', { totalScore: 45, grade: 'RED', dealerExternalId: null }),
    ]);
    const result = (await tool.execute({}, HQ_CTX)) as Record<string, unknown>;
    expect(listForStaff).toHaveBeenCalledTimes(1);
    const [identity, opts] = listForStaff.mock.calls[0] as unknown as [
      { scope: string; staffExtId: number },
      { date?: string; days: number },
    ];
    expect(identity).toMatchObject({ scope: 'HQ', staffExtId: 2 });
    expect(opts).toEqual({ date: undefined, days: 1 });
    const stores = result.stores as Array<{ storeName: string; totalScore: number }>;
    expect(stores.map((s) => s.storeName)).toEqual(['滨江店', '银泰店']); // 分低→高
    expect(result.dataDate).toBe('2026-12-09');
    expect(result.refused).toBe(false);
    expect(String(result.summary)).toContain('共 2 家门店');
    expect(String(result.summary)).toContain('平均健康分 63.5');
    expect(String(result.summary)).toContain('红 1');
  });

  it('DEALER 形态：身份透传 service 辖区过滤；指定辖区外门店 → 拒答文案说明能问的范围', async () => {
    // service 返回 = 辖区内已有快照的门店（过滤在 service，工具只信结果）
    const { tool, listForStaff } = buildTools([snap('88', '银泰店')]);
    await tool.execute({}, DEALER_CTX);
    const [identity] = listForStaff.mock.calls[0] as unknown as [{ scope: string }];
    expect(identity.scope).toBe('DEALER');

    const refuse = buildTools([snap('88', '银泰店')]); // 999 不在返回里 = 辖区外/无快照
    const result = (await refuse.tool.execute({ storeExternalId: 999 }, DEALER_CTX)) as Record<
      string,
      unknown
    >;
    expect(result.refused).toBe(true);
    expect(String(result.summary)).toContain('辖区');
  });

  it('STORE/SELF(美容师) 形态：指定 storeExternalId 直接拒答（service 不触）；未指定 → 本店单店口径', async () => {
    const selfStore = buildTools([snap('88', '银泰店', { totalScore: 82.5, grade: 'GREEN' })]);
    const refused = (await selfStore.tool.execute({ storeExternalId: 88 }, SELF_CTX)) as Record<
      string,
      unknown
    >;
    expect(refused.refused).toBe(true);
    expect(String(refused.summary)).toContain('只能查看本店');
    expect(selfStore.listForStaff).not.toHaveBeenCalled();

    const storeRefused = (await selfStore.tool.execute(
      { storeExternalId: 88 },
      STORE_CTX,
    )) as Record<string, unknown>;
    expect(storeRefused.refused).toBe(true);
    expect(selfStore.listForStaff).not.toHaveBeenCalled();

    const own = (await selfStore.tool.execute({}, SELF_CTX)) as Record<string, unknown>;
    const stores = own.stores as Array<{ storeName: string; totalScore: number }>;
    expect(stores).toHaveLength(1);
    expect(String(own.summary)).toContain('「银泰店」');
    expect(String(own.summary)).toContain('健康分 82.5');
    // SELF(美容师) 同样拒他店
    await expect(selfStore.tool.execute({ storeExternalId: 89 }, SELF_CTX)).resolves.toMatchObject({
      refused: true,
    });
  });

  it('美导（SELF+guide）形态：对齐 listForStaff 辖区视角，可查辖区多店/指定单店/多店趋势，越权拒答提辖区', async () => {
    const { tool, listForStaff } = buildTools([
      snap('88', '银泰店', { date: '2026-12-08', totalScore: 70, grade: 'YELLOW' }),
      snap('89', '滨江店', { date: '2026-12-08', totalScore: 90, grade: 'GREEN' }),
      snap('88', '银泰店', { date: '2026-12-09', totalScore: 80, grade: 'GREEN' }),
      snap('89', '滨江店', { date: '2026-12-09', totalScore: 50, grade: 'RED' }),
    ]);

    // 不指定门店 + days=2 → 辖区多店汇总 + 逐日均值趋势（不再按单店误裁）
    const multi = (await tool.execute({ days: 2 }, GUIDE_CTX)) as Record<string, unknown>;
    expect(listForStaff).toHaveBeenCalledTimes(1);
    expect(multi.refused).toBe(false);
    expect(multi.scope).toBe('DEALER');
    expect((multi.stores as Array<{ storeName: string }>).map((s) => s.storeName)).toEqual([
      '滨江店',
      '银泰店',
    ]);
    expect(multi.window).toEqual([
      { date: '2026-12-08', totalScore: 80, grade: 'YELLOW' },
      { date: '2026-12-09', totalScore: 65, grade: 'RED' },
    ]);

    // 指定辖区内 storeExternalId → 放行并出该店单店详情
    const single = (await tool.execute({ storeExternalId: 88 }, GUIDE_CTX)) as Record<
      string,
      unknown
    >;
    expect(single.refused).toBe(false);
    expect((single.stores as Array<{ storeName: string }>)[0].storeName).toBe('银泰店');
    expect(String(single.summary)).toContain('「银泰店」');

    // 指定辖区外 storeExternalId → 拒答文案说明辖区范围
    const out = (await tool.execute({ storeExternalId: 999 }, GUIDE_CTX)) as Record<
      string,
      unknown
    >;
    expect(out.refused).toBe(true);
    expect(String(out.summary)).toContain('辖区');

    // 按店名查辖区外 → 拒答提示辖区内门店（而非只能看本店）
    const miss = (await tool.execute({ storeName: '外区店' }, GUIDE_CTX)) as Record<
      string,
      unknown
    >;
    expect(miss.refused).toBe(true);
    expect(String(miss.summary)).toContain('辖区内门店');
  });

  it('店名问法：唯一匹配 → 单店明细；多家匹配 → 候选澄清列表；查无 → 拒答说明可问范围', async () => {
    const { tool, listForStaff } = buildTools([
      snap('88', '罗丽芬银泰店', { totalScore: 82, grade: 'GREEN' }),
      snap('89', '罗丽芬滨江店'),
    ]);
    const one = (await tool.execute({ storeName: '银泰' }, HQ_CTX)) as Record<string, unknown>;
    const oneStores = one.stores as Array<{ storeName: string; metrics: unknown }>;
    expect(oneStores).toHaveLength(1);
    expect(oneStores[0].storeName).toBe('罗丽芬银泰店');
    expect(oneStores[0].metrics).toBeDefined(); // 唯一匹配给全量明细
    expect(String(one.summary)).toContain('「罗丽芬银泰店」');
    expect(listForStaff).toHaveBeenCalledTimes(1);

    const multi = buildTools([
      snap('88', '罗丽芬银泰店'),
      snap('89', '罗丽芬银泰二店'),
      snap('90', '滨江店'),
    ]);
    const many = (await multi.tool.execute({ storeName: '银泰' }, HQ_CTX)) as Record<
      string,
      unknown
    >;
    expect(String(many.summary)).toContain('2 家门店名称含「银泰」');
    expect(many.hint).toContain('澄清');
    expect((many.stores as Array<Record<string, unknown>>)[0].metrics).toBeUndefined();

    const none = buildTools([snap('88', '银泰店')]);
    const miss = (await none.tool.execute({ storeName: '不存在店' }, HQ_CTX)) as Record<
      string,
      unknown
    >;
    expect(miss.refused).toBe(true);
    expect(String(miss.summary)).toContain('没有找到名称含「不存在店」');
    expect(String(miss.summary)).toContain('可查范围');
  });

  it('店名问法 days>1：同名店多日行先按数据日去重到店，唯一匹配直接出单店趋势（不误判多家）', async () => {
    const { tool } = buildTools(
      [
        snap('55', '百合春天', { date: '2026-12-07', totalScore: 10, grade: 'RED' }),
        snap('55', '百合春天', { date: '2026-12-08', totalScore: 20, grade: 'RED' }),
        snap('55', '百合春天', { date: '2026-12-09', totalScore: 30, grade: 'RED' }),
        snap('56', '还童岛', { date: '2026-12-09' }),
      ],
      '2026-12-09',
    );
    const result = (await tool.execute({ storeName: '百合春天', days: 7 }, HQ_CTX)) as Record<
      string,
      unknown
    >;
    expect(result.refused).toBe(false);
    const stores = result.stores as Array<{ storeName: string }>;
    expect(stores).toHaveLength(1); // 单店明细，不是候选澄清列表
    const window = result.window as Array<{ date: string; totalScore: number; grade: string }>;
    expect(window).toEqual([
      { date: '2026-12-07', totalScore: 10, grade: 'RED' },
      { date: '2026-12-08', totalScore: 20, grade: 'RED' },
      { date: '2026-12-09', totalScore: 30, grade: 'RED' },
    ]);
    expect(String(result.summary)).toContain('近 7 天');
  });

  it('STORE/SELF 店名问法查他店名 → 拒答（只能看本店）', async () => {
    const { tool } = buildTools([snap('88', '银泰店')]);
    const result = (await tool.execute({ storeName: '别家店' }, SELF_CTX)) as Record<
      string,
      unknown
    >;
    expect(result.refused).toBe(true);
    expect(String(result.summary)).toContain('只能查看本店');
  });

  it('STORE/SELF 未关联门店档案（service 403）→ 可读文案拒答，不断流', async () => {
    const { tool } = buildTools(
      new ForbiddenBusinessException('当前账号未关联门店档案，无法查看门店健康度', 'NO_BINDING'),
    );
    const result = (await tool.execute({}, SELF_CTX)) as Record<string, unknown>;
    expect(result.refused).toBe(true);
    expect(String(result.summary)).toContain('未关联门店档案');
  });

  it('date 显式透传；days 直调超限收窄 30（注册表 zod 已拒 31）', async () => {
    const { tool, listForStaff } = buildTools([snap('88', '银泰店')]);
    await tool.execute({ date: '2026-12-08', days: 999 }, HQ_CTX);
    expect(listForStaff).toHaveBeenCalledWith(expect.anything(), {
      date: '2026-12-08',
      days: 30,
    });
  });

  it('days>1 窗口：单店 = 逐日综合分/档（升序、缺日不补）；多店 = 当日有分门店均值 + 多数档', async () => {
    const single = buildTools(
      [
        snap('88', '银泰店', { date: '2026-12-07', totalScore: 60, grade: 'YELLOW' }),
        snap('88', '银泰店', { date: '2026-12-09', totalScore: 82, grade: 'GREEN' }),
        // 12-08 缺快照 → 不补
      ],
      '2026-12-09',
    );
    const r1 = (await single.tool.execute({ days: 3 }, SELF_CTX)) as Record<string, unknown>;
    expect(r1.window).toEqual([
      { date: '2026-12-07', totalScore: 60, grade: 'YELLOW' },
      { date: '2026-12-09', totalScore: 82, grade: 'GREEN' },
    ]);

    const multi = buildTools([
      snap('88', '银泰店', { date: '2026-12-08', totalScore: 70, grade: 'YELLOW' }),
      snap('89', '滨江店', { date: '2026-12-08', totalScore: 90, grade: 'GREEN' }),
      snap('90', '旺角店', { date: '2026-12-08', totalScore: null, grade: 'UNKNOWN' }),
    ]);
    const r2 = (await multi.tool.execute({ days: 2 }, HQ_CTX)) as Record<string, unknown>;
    expect(r2.window).toEqual([{ date: '2026-12-08', totalScore: 80, grade: 'YELLOW' }]);
    expect(String(r2.summary)).toContain('均值');
  });

  it('空快照 → 提示每日 04:00 出昨日数据（T+1），refused=false', async () => {
    const { tool } = buildTools([], '2026-12-09');
    const result = (await tool.execute({}, HQ_CTX)) as Record<string, unknown>;
    expect(result.refused).toBe(false);
    expect(String(result.summary)).toContain('快照');
    expect(String(result.summary)).toContain('04:00');
    expect(result.hint).toContain('04:00');
    expect(result.stores).toEqual([]);
  });

  it('分→元字符串随行（模型不做算术）；指标 null 条目原样保留', async () => {
    const { tool } = buildTools([snap('88', '银泰店')]);
    const result = (await tool.execute({}, HQ_CTX)) as {
      stores: Array<{ metrics: Record<string, { valueYuan?: string; value: number | null }> }>;
    };
    const metrics = result.stores[0].metrics;
    expect(metrics.attributedRevenueFen).toMatchObject({ valueYuan: '35000' });
    expect(metrics.attributedRevenueFen).toMatchObject({
      value: 3_500_000,
    });
    expect(metrics.performanceAmountFen).toBeNull();
  });

  it('多店超上限：只附分最低 8 家，summary/hint 覆盖全量分布', async () => {
    const items = Array.from({ length: 10 }, (_, i) =>
      snap(String(100 + i), `门店${i}`, { totalScore: 40 + i, grade: i < 2 ? 'RED' : 'GREEN' }),
    );
    const { tool } = buildTools(items);
    const result = (await tool.execute({}, HQ_CTX)) as Record<string, unknown>;
    const stores = result.stores as Array<{ storeName: string }>;
    expect(stores).toHaveLength(8);
    expect(stores[0].storeName).toBe('门店0'); // 40 分最低（RED）排最前
    expect(String(result.summary)).toContain('共 10 家门店');
    expect(String(result.summary)).toContain('最需关注的 8 家');
    expect(result.hint).toContain('8 家');
  });
});

// ─── seed staff_chat tools.allow 断言（M4-A 教训：注册 ≠ 挂载）────────────────

/** 从 seed.ts 文本提取 staff_chat 场景 tools.allow 白名单（不执行 seed） */
function loadStaffChatAllow(): string[] {
  const candidates = [
    path.resolve(process.cwd(), 'infra/database/prisma/seed.ts'),
    path.resolve(process.cwd(), '../../infra/database/prisma/seed.ts'),
  ];
  const file = candidates.find((p) => existsSync(p));
  if (!file) throw new Error('找不到 infra/database/prisma/seed.ts（cwd 须为仓根或 apps/api）');
  const text = readFileSync(file, 'utf8');
  const sceneIdx = text.indexOf("sceneKey: 'staff_chat'");
  expect(sceneIdx).toBeGreaterThan(-1);
  const allowIdx = text.indexOf('allow: [', sceneIdx);
  const endIdx = text.indexOf(']', allowIdx);
  return [...text.slice(allowIdx, endIdx).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
}

/** staff 注册表全部已登记工具名（构建只闭包不触 service，空壳即安全） */
function allRegisteredStaffToolNames(): string[] {
  return [
    ...buildStaffMonoTools({} as never),
    ...buildStaffTaskTools({} as never),
    ...buildStaffCustomerTools({} as never),
    ...buildStaffPerformanceTools({} as never),
    ...buildStaffStoreHealthTools({} as never),
  ].map((t) => t.name);
}

describe('seed staff_chat tools.allow（M4-A 教训断言）', () => {
  it('白名单含 query_store_health', () => {
    expect(loadStaffChatAllow()).toContain('query_store_health');
  });

  it('staff 注册表每一个已登记工具都被挂进白名单（防未来再漏挂）', () => {
    const allow = new Set(loadStaffChatAllow());
    const registered = allRegisteredStaffToolNames();
    expect(registered.length).toBeGreaterThan(0);
    const missing = registered.filter((name) => !allow.has(name));
    expect(missing).toEqual([]);
  });
});
