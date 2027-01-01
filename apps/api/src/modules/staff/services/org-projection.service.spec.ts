import { describe, expect, it } from 'vitest';
import { Prisma } from '@meiliclub/database';
import type { OrgProjectionPayload } from '@meiliclub/shared';
import {
  ORG_PROJECTION_APPLIED_AT_KEY,
  ORG_PROJECTION_APPLIED_FULL_KEY,
  ORG_PROJECTION_APPLIED_REVISION_KEY,
} from '@meiliclub/shared';
import {
  ORG_PROJECTION_REVISION_KEY,
  OrgProjectionService,
  compareOrgProjectionRevisions,
} from './org-projection.service';

function member(over: Record<string, unknown> = {}) {
  return {
    personExtId: 501,
    name: '王小丽',
    phone: '13800000001',
    wecomUserid: 'wangxl',
    title: '资深美容师',
    roles: ['expert'],
    status: 1 as const,
    expertExtIds: [301],
    guideExtIds: [],
    staffExtIds: [],
    baseUserIds: [],
    storeExternalIds: [88],
    dealerExternalIds: [88],
    wecomDeptIds: ['2'],
    ...over,
  };
}

function projection(over: Partial<OrgProjectionPayload> = {}): OrgProjectionPayload {
  return {
    revision: '20261231-001',
    generatedAt: '2026-12-31T03:30:00.000Z',
    full: false,
    members: [member()],
    ...over,
  };
}

function pick(obj: any, select?: Record<string, unknown>) {
  if (!select) return obj;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(select)) out[key] = obj[key];
  return out;
}

/** 内存版 Prisma 假实现（只覆盖 OrgProjectionService 用到的 3 个模型） */
function makeFakePrisma(
  seed: { employees?: any[]; storeStaff?: any[]; settings?: Record<string, string> } = {},
) {
  const employees = new Map<string, any>();
  for (const e of seed.employees ?? []) {
    employees.set(e.id, {
      personExtId: null,
      wecomUserid: `wx_${e.id}`,
      phone: null,
      title: null,
      wecomDeptId: null,
      bio: null,
      skills: null,
      sort: 0,
      maxActiveCustomers: null,
      acceptingNew: true,
      qrUrl: null,
      contactWayConfigId: null,
      pluginConfigId: null,
      avatar: null,
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      ...e,
    });
  }
  const storeStaffs = new Map<string, any>();
  for (const s of seed.storeStaff ?? []) {
    storeStaffs.set(s.id, {
      personExtId: null,
      wecomUserid: null,
      storeExternalId: null,
      employeeId: null,
      isActive: true,
      ...s,
    });
  }
  const settings = new Map<string, any>(
    Object.entries(seed.settings ?? {}).map(([key, value]) => [key, { key, value }]),
  );
  let seq = 0;

  const prisma: any = {
    _employees: employees,
    _storeStaffs: storeStaffs,
    _settings: settings,
    systemSetting: {
      findUnique: async ({ where, select }: any) => {
        const row = settings.get(where.key);
        return row ? pick(row, select) : null;
      },
      upsert: async ({ where, create, update }: any) => {
        const cur = settings.get(where.key);
        if (cur) {
          Object.assign(cur, update);
          return cur;
        }
        const row = { id: `set_${++seq}`, ...create };
        settings.set(where.key, row);
        return row;
      },
    },
    employee: {
      findFirst: async ({ where, select }: any) => {
        const row = [...employees.values()].find((e) => e.personExtId === where.personExtId);
        return row ? pick(row, select) : null;
      },
      findUnique: async ({ where, select }: any) => {
        const row = [...employees.values()].find((e) => e.wecomUserid === where.wecomUserid);
        return row ? pick(row, select) : null;
      },
      findMany: async ({ where, select }: any) => {
        const rows = [...employees.values()].filter((e) => e.phone === where.phone);
        return where?.phone == null ? [] : rows.map((e) => pick(e, select));
      },
      create: async ({ data, select }: any) => {
        for (const e of employees.values()) {
          if (e.wecomUserid === data.wecomUserid) {
            throw new Prisma.PrismaClientKnownRequestError('unique', {
              code: 'P2002',
              clientVersion: '7.2.0',
            });
          }
        }
        const row = { id: `emp_${++seq}`, createdAt: new Date(), ...data };
        employees.set(row.id, row);
        return pick(row, select);
      },
      update: async ({ where, data }: any) => {
        const row = employees.get(where.id);
        if (!row) throw new Error(`employee ${where.id} not found`);
        Object.assign(row, data);
        return row;
      },
      count: async ({ where }: any = {}) =>
        [...employees.values()].filter(
          (e) => where?.isActive === undefined || e.isActive === where.isActive,
        ).length,
    },
    storeStaff: {
      findUnique: async ({ where, select }: any) => {
        const row = [...storeStaffs.values()].find((s) => s.externalId === where.externalId);
        return row ? pick(row, select) : null;
      },
      findFirst: async ({ where, select }: any) => {
        const row = [...storeStaffs.values()].find(
          (s) =>
            s.employeeId === where.employeeId &&
            (where?.id?.not === undefined || s.id !== where.id.not),
        );
        return row ? pick(row, select) : null;
      },
      update: async ({ where, data }: any) => {
        const row = storeStaffs.get(where.id);
        if (!row) throw new Error(`storeStaff ${where.id} not found`);
        Object.assign(row, data);
        return row;
      },
    },
  };
  return prisma;
}

describe('compareOrgProjectionRevisions', () => {
  it('纯数字按数值比较，非数字按字典序，相同为 0', () => {
    expect(compareOrgProjectionRevisions('10', '9')).toBe(1);
    expect(compareOrgProjectionRevisions('9', '10')).toBe(-1);
    expect(compareOrgProjectionRevisions('20261231-001', '20261231-001')).toBe(0);
    expect(compareOrgProjectionRevisions('20261231-001', '20261231-002')).toBe(-1);
  });
});

describe('OrgProjectionService（mono org.projection 投影消费）', () => {
  it('无命中且有 wecomUserid → 新建 Employee 投影并持久化 revision', async () => {
    const prisma = makeFakePrisma();
    const svc = new OrgProjectionService(prisma);
    const outcome = await svc.applyProjection(projection());

    expect(outcome.skipped).toBeUndefined();
    expect(outcome.employees.created).toBe(1);
    const [created] = [...prisma._employees.values()];
    expect(created).toMatchObject({
      name: '王小丽',
      wecomUserid: 'wangxl',
      phone: '13800000001',
      personExtId: 501,
      title: '资深美容师',
      wecomDeptId: 2,
      isActive: true,
    });
    expect(prisma._settings.get(ORG_PROJECTION_REVISION_KEY).value).toBe('20261231-001');
    expect(prisma._settings.get(ORG_PROJECTION_APPLIED_REVISION_KEY).value).toBe('20261231-001');
    expect(prisma._settings.get(ORG_PROJECTION_APPLIED_FULL_KEY).value).toBe('false');
    expect(new Date(prisma._settings.get(ORG_PROJECTION_APPLIED_AT_KEY).value).toString()).not.toBe(
      'Invalid Date',
    );
  });

  it('命中员工 → 只更新 mono 管辖字段，绝不覆盖本地顾问属性', async () => {
    const prisma = makeFakePrisma({
      employees: [
        {
          id: 'emp_1',
          name: '旧名',
          wecomUserid: 'wangxl',
          personExtId: 501,
          title: '旧职务',
          phone: '13800000000',
          bio: '本地简介',
          skills: '售后,退换货',
          sort: 7,
          maxActiveCustomers: 30,
          acceptingNew: false,
          qrUrl: 'qr-local',
          contactWayConfigId: 'cfg-local',
          pluginConfigId: 'plugin-local',
          avatar: 'avatar-local',
        },
      ],
    });
    const svc = new OrgProjectionService(prisma);
    const outcome = await svc.applyProjection(projection());

    expect(outcome.employees.updated).toBe(1);
    expect(prisma._employees.get('emp_1')).toMatchObject({
      // mono 管辖字段更新
      name: '王小丽',
      phone: '13800000001',
      wecomUserid: 'wangxl',
      personExtId: 501,
      title: '资深美容师',
      wecomDeptId: 2,
      isActive: true,
      // 本地顾问属性原样保留
      bio: '本地简介',
      skills: '售后,退换货',
      sort: 7,
      maxActiveCustomers: 30,
      acceptingNew: false,
      qrUrl: 'qr-local',
      contactWayConfigId: 'cfg-local',
      pluginConfigId: 'plugin-local',
      avatar: 'avatar-local',
    });
  });

  it('status=0 → Employee 与 StoreStaff 软停用（不删除、保留已有引用）', async () => {
    const prisma = makeFakePrisma({
      employees: [{ id: 'emp_1', wecomUserid: 'wangxl', personExtId: 501, isActive: true }],
      storeStaff: [
        { id: 'ss_1', externalId: 301, employeeId: 'emp_1', isActive: true, storeExternalId: 88 },
      ],
    });
    const svc = new OrgProjectionService(prisma);
    const outcome = await svc.applyProjection(projection({ members: [member({ status: 0 })] }));

    expect(outcome.employees.deactivated).toBe(1);
    expect(outcome.storeStaff.deactivated).toBe(1);
    expect(prisma._employees.get('emp_1').isActive).toBe(false);
    expect(prisma._storeStaffs.get('ss_1').isActive).toBe(false);
    expect(prisma._storeStaffs.get('ss_1').employeeId).toBe('emp_1');
    expect(prisma._storeStaffs.size).toBe(1);
  });

  it('StoreStaff 同步：按 expertExtIds 写 personExtId/wecomUserid，并直连配对空 employeeId', async () => {
    const prisma = makeFakePrisma({
      employees: [{ id: 'emp_1', wecomUserid: 'wangxl', personExtId: 501 }],
      storeStaff: [
        { id: 'ss_1', externalId: 301, employeeId: null, personExtId: null, wecomUserid: null },
      ],
    });
    const svc = new OrgProjectionService(prisma);
    const outcome = await svc.applyProjection(projection());

    expect(outcome.storeStaff.updated).toBe(1);
    expect(outcome.storeStaff.paired).toBe(1);
    expect(prisma._storeStaffs.get('ss_1')).toMatchObject({
      personExtId: 501,
      wecomUserid: 'wangxl',
      employeeId: 'emp_1',
      isActive: true,
    });
  });

  it('手工配对（MANUAL）保留：已有 employeeId 不被覆盖，差异进冲突清单', async () => {
    const prisma = makeFakePrisma({
      employees: [
        { id: 'emp_1', wecomUserid: 'wangxl', personExtId: 501 },
        { id: 'emp_manual', wecomUserid: 'manual', personExtId: 999 },
      ],
      storeStaff: [{ id: 'ss_1', externalId: 301, employeeId: 'emp_manual' }],
    });
    const svc = new OrgProjectionService(prisma);
    const outcome = await svc.applyProjection(projection());

    expect(outcome.storeStaff.paired).toBe(0);
    expect(prisma._storeStaffs.get('ss_1').employeeId).toBe('emp_manual');
    expect(outcome.conflicts.some((c) => c.reason.includes('已有配对'))).toBe(true);
  });

  it('同 revision 两分片都应用：分片 1 落库后分片 2 不被跳过', async () => {
    const prisma = makeFakePrisma();
    const svc = new OrgProjectionService(prisma);
    const revision = '20261231-003';

    const first = await svc.applyProjection(
      projection({
        revision,
        members: [member({ personExtId: 501, wecomUserid: 'wangxl', expertExtIds: [301] })],
      }),
    );
    const second = await svc.applyProjection(
      projection({
        revision,
        members: [
          member({
            personExtId: 502,
            name: '李四',
            phone: '13800000002',
            wecomUserid: 'lisi',
            expertExtIds: [302],
          }),
        ],
      }),
    );

    expect(first.skipped).toBeUndefined();
    expect(second.skipped).toBeUndefined();
    expect(first.employees.created).toBe(1);
    expect(second.employees.created).toBe(1);
    expect(prisma._employees.size).toBe(2);
    expect([...prisma._employees.values()].map((e) => e.wecomUserid).sort()).toEqual([
      'lisi',
      'wangxl',
    ]);
    expect(prisma._settings.get(ORG_PROJECTION_REVISION_KEY).value).toBe(revision);
  });

  it('旧 revision 跳过：不处理成员且不覆盖已应用版本', async () => {
    const prisma = makeFakePrisma({
      settings: { [ORG_PROJECTION_REVISION_KEY]: '20261231-002' },
      employees: [{ id: 'emp_1', wecomUserid: 'wangxl', personExtId: 501, name: '旧名' }],
    });
    const svc = new OrgProjectionService(prisma);

    const stale = await svc.applyProjection(projection({ revision: '20261231-001' }));
    expect(stale.skipped).toBe('STALE_REVISION');
    expect(stale.employees.updated).toBe(0);
    expect(prisma._employees.get('emp_1').name).toBe('旧名');
    expect(prisma._settings.get(ORG_PROJECTION_REVISION_KEY).value).toBe('20261231-002');
  });

  it('重复同片（同 revision）幂等：不重复建员工，已应用版本保持', async () => {
    const prisma = makeFakePrisma();
    const svc = new OrgProjectionService(prisma);
    const payload = projection({ revision: '5' });
    const first = await svc.applyProjection(payload);
    const second = await svc.applyProjection(payload);

    expect(first.employees.created).toBe(1);
    expect(second.skipped).toBeUndefined();
    expect(second.employees.created).toBe(0);
    expect(second.employees.updated).toBe(1);
    expect(prisma._employees.size).toBe(1);
    expect(prisma._settings.get(ORG_PROJECTION_REVISION_KEY).value).toBe('5');
  });

  it('无法匹配（无 personExtId 命中、无 wecomUserid、无 phone）→ 不新建，进冲突清单', async () => {
    const prisma = makeFakePrisma({
      storeStaff: [{ id: 'ss_1', externalId: 301, employeeId: null }],
    });
    const svc = new OrgProjectionService(prisma);
    const outcome = await svc.applyProjection(
      projection({
        members: [member({ personExtId: null, wecomUserid: null, phone: null })],
      }),
    );

    expect(outcome.employees.created).toBe(0);
    expect(outcome.conflicts.some((c) => c.table === 'employees' && c.status === 'no_match')).toBe(
      true,
    );
    expect(prisma._storeStaffs.get('ss_1').employeeId).toBeNull();
  });

  it('手机号多命中歧义 → 不猜，进冲突清单', async () => {
    const prisma = makeFakePrisma({
      employees: [
        { id: 'emp_a', wecomUserid: 'a', phone: '13800000001' },
        { id: 'emp_b', wecomUserid: 'b', phone: '13800000001' },
      ],
    });
    const svc = new OrgProjectionService(prisma);
    const outcome = await svc.applyProjection(
      projection({ members: [member({ personExtId: null, wecomUserid: null })] }),
    );
    expect(outcome.employees.updated).toBe(0);
    expect(outcome.conflicts.some((c) => c.reason.includes('歧义'))).toBe(true);
  });

  it('门店归属差异不强行改店，保留本地 storeExternalId 并记冲突', async () => {
    const prisma = makeFakePrisma({
      employees: [{ id: 'emp_1', wecomUserid: 'wangxl', personExtId: 501 }],
      storeStaff: [{ id: 'ss_1', externalId: 301, storeExternalId: 77, employeeId: 'emp_1' }],
    });
    const svc = new OrgProjectionService(prisma);
    const outcome = await svc.applyProjection(
      projection({ members: [member({ storeExternalIds: [88] })] }),
    );
    expect(prisma._storeStaffs.get('ss_1').storeExternalId).toBe(77);
    expect(outcome.conflicts.some((c) => c.reason.includes('门店归属差异'))).toBe(true);
  });

  it('full=true 仅处理显式列出成员，未列出员工不被停用', async () => {
    const prisma = makeFakePrisma({
      employees: [
        { id: 'emp_1', wecomUserid: 'wangxl', personExtId: 501, isActive: true },
        { id: 'emp_2', wecomUserid: 'other', personExtId: 999, isActive: true },
      ],
    });
    const svc = new OrgProjectionService(prisma);
    await svc.applyProjection(projection({ full: true }));
    expect(prisma._employees.get('emp_2').isActive).toBe(true);
  });
});
