import { beforeEach, describe, expect, it, vi } from 'vitest';

const currentSettings: Record<string, string | undefined> = {};
let currentStateJson: string | undefined;
let settingsVersion = 7;
const reloadMock = vi.fn(async () => {
  settingsVersion += 1;
});
const upsertMock = vi.fn(async () => ({}));

vi.mock('../../../trpc/trpc', () => {
  const proc = (fn: unknown) => fn;
  const builder = {
    query: proc,
    mutation: proc,
    input: () => ({ query: proc, mutation: proc }),
  };
  return {
    router: (def: unknown) => def,
    permissionProcedure: () => ({
      query: proc,
      mutation: proc,
    }),
    protectedProcedure: builder,
    getSettingsService: () => ({
      get: (key: string) =>
        key === 'SETUP_WIZARD_STATE' ? currentStateJson : currentSettings[key],
      getSource: () => 'none',
      getVersion: () => settingsVersion,
      reload: reloadMock,
    }),
    getRedisService: () => ({ ping: async () => true }),
    getWechatService: () => ({ getAccessToken: async () => 'wx-token' }),
    getWecomApiService: () => ({
      getAccessToken: async () => 'wecom-token',
      listDepartments: async () => ({ department: [{ id: 1, name: '总部' }] }),
    }),
    getItemcodeClientService: () => ({
      isEnabled: () => false,
      configGaps: () => ['ITEMCODE_API_URL'],
      probe: async () => ({
        ok: false,
        appId: '',
        latencyMs: 1,
        clockSkewSeconds: null,
        warning: null,
        error: { code: 'NOT_CONFIGURED', message: '未启用' },
      }),
      dictPage: async () => ({ items: [], hasMore: false }),
    }),
    getStoreLiveCodeBatchService: () => ({
      preflight: async () => ({
        credentialReady: true,
        toCreate: [],
        skippedBound: [],
        missingEmployees: [],
      }),
    }),
  };
});

vi.mock('../../../prisma/prisma.service', () => ({ PrismaService: class {} }));

import { systemRouter } from './system.router';
import { __resetSetupProbeCacheForTest } from '../setup-probes';

const countFns = () => vi.fn(async () => 1);

function makePrisma() {
  return {
    admin: { count: countFns() },
    dealer: { count: countFns() },
    store: { count: countFns() },
    wecomDepartment: { count: countFns() },
    employee: { count: countFns() },
    storeStaff: { count: countFns() },
    areaCode: { count: countFns() },
    product: { count: countFns() },
    membershipLevel: { count: countFns() },
    couponTemplate: { count: countFns() },
    staffAccount: {
      count: countFns(),
      findFirst: vi.fn(async () => ({ lastSeenAt: new Date('2026-12-24T00:00:00.000Z') })),
    },
    profitSharingRule: { count: countFns() },
    llmConfig: { findUnique: vi.fn(async () => null) },
    agentProfile: { findMany: vi.fn(async () => []) },
    itemcodeEvent: { findFirst: vi.fn(async () => null) },
    itemcodeInboxEvent: { findFirst: vi.fn(async () => null) },
    systemSetting: {
      upsert: upsertMock,
      findUnique: vi.fn(async () => null),
    },
  } as any;
}

const handler = (name: string) => (systemRouter as any)[name] as (opts: any) => Promise<any>;

const adminUser = { id: 'admin-1', roles: [{ slug: 'super_admin' }], permissions: [] };
const systemReader = { id: 'admin-2', roles: [{ slug: 'operator' }], permissions: ['system:read'] };
const noPermUser = { id: 'admin-3', roles: [{ slug: 'viewer' }], permissions: ['order:read'] };

beforeEach(() => {
  Object.keys(currentSettings).forEach((k) => delete currentSettings[k]);
  currentStateJson = undefined;
  settingsVersion = 7;
  reloadMock.mockClear();
  upsertMock.mockClear();
  __resetSetupProbeCacheForTest();
});

describe('system.setupStatus 权限与派生', () => {
  it('无任何相关权限 → FORBIDDEN', async () => {
    await expect(
      handler('setupStatus')({ ctx: { user: noPermUser, prisma: makePrisma() } }),
    ).rejects.toThrow(/初始化引导访问权限/);
  });

  it('仅持 system:read 可访问并返回派生结果', async () => {
    const res = await handler('setupStatus')({
      ctx: { user: systemReader, prisma: makePrisma() },
    });
    expect(res.coreStageTotal).toBe(6);
    expect(res.stages).toHaveLength(7);
    expect(res.steps.length).toBeGreaterThan(10);
    expect(res.settingsVersion).toBe(7);
    // 空配置下 foundation 不应完成
    expect(res.coreCompleted).toBe(false);
  });

  it('super_admin 可访问；UX 状态 JSON 被读取进结果', async () => {
    currentStateJson = JSON.stringify({
      manualConfirmed: { 'wecom.manual': { at: '2026-12-24T00:00:00.000Z', byId: 'a' } },
      completedAt: '2026-12-24T05:00:00.000Z',
    });
    const res = await handler('setupStatus')({
      ctx: { user: adminUser, prisma: makePrisma() },
    });
    expect(res.completedAt).toBe('2026-12-24T05:00:00.000Z');
    const manual = res.steps.find((s: any) => s.key === 'wecom.manual');
    // 但 stage 仍 locked（底座未就绪），manualConfirmed 标记为 true
    expect(manual.manualConfirmed).toBe(true);
  });
});

describe('system.confirmSetupStep 校验与写入', () => {
  it('未知步骤 / 非人工步骤 confirm_manual / 不可跳过步骤 skip → BAD_REQUEST', async () => {
    const opts = (input: any) => ({
      ctx: { user: adminUser, prisma: makePrisma() },
      input,
    });
    await expect(
      handler('confirmSetupStep')(opts({ stepKey: 'nope', action: 'skip' })),
    ).rejects.toThrow(/未知初始化步骤/);
    await expect(
      handler('confirmSetupStep')(
        opts({ stepKey: 'itemcode.credentials', action: 'confirm_manual' }),
      ),
    ).rejects.toThrow(/不是人工确认步骤/);
    await expect(
      handler('confirmSetupStep')(opts({ stepKey: 'wecom.manual', action: 'skip' })),
    ).rejects.toThrow(/不可跳过/);
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('可选步骤 skip → 写入 SETUP_WIZARD_STATE 并 reload 缓存', async () => {
    const res = await handler('confirmSetupStep')({
      ctx: { user: adminUser, prisma: makePrisma() },
      input: { stepKey: 'extra.kf', action: 'skip' },
    });
    expect(res.success).toBe(true);
    expect(res.state.skipped['extra.kf']).toBeTruthy();
    expect(res.state.skipped['extra.kf'].byId).toBe('admin-1');
    expect(upsertMock).toHaveBeenCalledTimes(1);
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it('人工确认 → 写入 manualConfirmed；complete → 写入 completedAt', async () => {
    const ctx = { user: adminUser, prisma: makePrisma() };
    const confirmed = await handler('confirmSetupStep')({
      ctx,
      input: { stepKey: 'itemcode.manual', action: 'confirm_manual' },
    });
    expect(confirmed.state.manualConfirmed['itemcode.manual'].byId).toBe('admin-1');

    currentStateJson = JSON.stringify(confirmed.state);
    const completed = await handler('confirmSetupStep')({
      ctx,
      input: { action: 'complete' },
    });
    expect(completed.state.completedAt).toBeTruthy();
    expect(completed.state.completedById).toBe('admin-1');
    expect(completed.state.manualConfirmed['itemcode.manual']).toBeTruthy();
  });

  it('无权限用户不能确认 → FORBIDDEN', async () => {
    await expect(
      handler('confirmSetupStep')({
        ctx: { user: noPermUser, prisma: makePrisma() },
        input: { stepKey: 'extra.kf', action: 'skip' },
      }),
    ).rejects.toThrow(/初始化引导访问权限/);
    expect(upsertMock).not.toHaveBeenCalled();
  });
});

describe('system.runSetupProbe 校验', () => {
  it('未知步骤 / 无探针步骤 / 探针不属于步骤 → BAD_REQUEST', async () => {
    const opts = (input: any) => ({
      ctx: { user: adminUser, prisma: makePrisma() },
      input,
    });
    await expect(handler('runSetupProbe')(opts({ stepKey: 'nope' }))).rejects.toThrow(
      /未知初始化步骤/,
    );
    await expect(handler('runSetupProbe')(opts({ stepKey: 'foundation.infra' }))).rejects.toThrow(
      /没有可执行的探针/,
    );
    await expect(
      handler('runSetupProbe')(opts({ stepKey: 'miniapp.access', probeKey: 'wecom.org' })),
    ).rejects.toThrow(/不属于步骤/);
  });

  it('指定探针执行并返回结果（不入库、不写状态）', async () => {
    Object.assign(currentSettings, { WX_APP_ID: 'wxapp1', WX_APP_SECRET: 'sec' });
    const res = await handler('runSetupProbe')({
      ctx: { user: systemReader, prisma: makePrisma() },
      input: { stepKey: 'miniapp.access', probeKey: 'miniapp.token' },
    });
    expect(res.stepKey).toBe('miniapp.access');
    expect(res.results).toHaveLength(1);
    expect(res.results[0].probeKey).toBe('miniapp.token');
    expect(res.results[0].ok).toBe(true);
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('无权限用户不能执行探针 → FORBIDDEN', async () => {
    await expect(
      handler('runSetupProbe')({
        ctx: { user: noPermUser, prisma: makePrisma() },
        input: { stepKey: 'miniapp.access' },
      }),
    ).rejects.toThrow(/初始化引导访问权限/);
  });
});
