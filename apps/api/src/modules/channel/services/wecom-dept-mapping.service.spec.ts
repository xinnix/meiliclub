import { describe, expect, it, vi } from 'vitest';
import { WecomDeptMappingService } from './wecom-dept-mapping.service';

/** 企微部门↔门店映射：名称建议（EXACT/FUZZY）+ 绑定排他 */
function createCtx(opts: {
  depts?: any[];
  stores?: any[];
  employees?: { wecomDeptId: number | null; _count: { _all: number } }[];
  bindCount?: number;
}) {
  const updateMany = vi.fn(async () => ({ count: opts.bindCount ?? 1 }));
  const findUnique = vi.fn(
    async ({ where }: any) => opts.depts?.find((d) => d.deptId === where.deptId) ?? null,
  );
  const prisma: any = {
    wecomDepartment: {
      findMany: vi.fn(async () => opts.depts ?? []),
      updateMany,
      findUnique,
    },
    store: {
      findMany: vi.fn(async () => opts.stores ?? []),
      findFirst: vi.fn(async () => ({ id: 's1' })),
    },
    employee: { groupBy: vi.fn(async () => opts.employees ?? []) },
  };
  const service = new WecomDeptMappingService(prisma);
  return { service, updateMany };
}

describe('WecomDeptMappingService.list', () => {
  it('归一化后全等 → EXACT 建议（剥「经销商/店」后缀）', async () => {
    const { service } = createCtx({
      depts: [
        {
          deptId: 10,
          name: '罗丽芬滨江经销商',
          parentId: null,
          storeId: null,
          syncedAt: new Date(),
        },
      ],
      stores: [{ id: 's1', name: '罗丽芬滨江店', externalId: 101 }],
    });
    const rows = await service.list();
    expect(rows[0].suggestion).toEqual({
      storeId: 's1',
      storeName: '罗丽芬滨江店',
      confidence: 'EXACT',
    });
  });

  it('包含命中 → FUZZY；已绑定部门不再出建议', async () => {
    const { service } = createCtx({
      depts: [
        { deptId: 10, name: '杭州罗丽芬滨江', parentId: null, storeId: null, syncedAt: new Date() },
        { deptId: 11, name: '已绑定部门', parentId: null, storeId: 's1', syncedAt: new Date() },
      ],
      stores: [{ id: 's1', name: '滨江店', externalId: 101 }],
    });
    const rows = await service.list();
    expect(rows[0].suggestion).toMatchObject({ storeId: 's1', confidence: 'FUZZY' });
    expect(rows[1].suggestion).toBeNull();
    expect(rows[1].store).toEqual({ id: 's1', name: '滨江店' });
  });

  it('单字名（归一化后 <2 字）不参与匹配，防误配', async () => {
    const { service } = createCtx({
      depts: [{ deptId: 10, name: '东', parentId: null, storeId: null, syncedAt: new Date() }],
      stores: [{ id: 's1', name: '东区店', externalId: 101 }],
    });
    const rows = await service.list();
    expect(rows[0].suggestion).toBeNull();
  });

  it('在职成员数按 wecomDeptId 汇总', async () => {
    const { service } = createCtx({
      depts: [{ deptId: 10, name: 'A', parentId: null, storeId: null, syncedAt: new Date() }],
      stores: [],
      employees: [{ wecomDeptId: 10, _count: { _all: 3 } }],
    });
    const rows = await service.list();
    expect(rows[0].employeeCount).toBe(3);
  });

  it('透传 parentId 与 order（根部门 parentId 为 null 或 1 原样返回）', async () => {
    const { service } = createCtx({
      depts: [
        {
          deptId: 1,
          name: '品牌总部',
          parentId: 1,
          order: 0,
          storeId: null,
          syncedAt: new Date(),
        },
        {
          deptId: 10,
          name: '滨江店',
          parentId: 1,
          order: 2,
          storeId: null,
          syncedAt: new Date(),
        },
        {
          deptId: 20,
          name: '独立部门',
          parentId: null,
          order: 5,
          storeId: null,
          syncedAt: new Date(),
        },
      ],
      stores: [],
    });
    const rows = await service.list();
    const byId = new Map(rows.map((r) => [r.deptId, r]));
    expect(byId.get(1)).toMatchObject({ parentId: 1, order: 0 });
    expect(byId.get(10)).toMatchObject({ parentId: 1, order: 2, parentName: '品牌总部' });
    expect(byId.get(20)).toMatchObject({ parentId: null, order: 5, parentName: null });
  });
});

describe('WecomDeptMappingService.bind/unbind', () => {
  it('绑定：门店不存在抛错', async () => {
    const { service } = createCtx({ stores: [] });
    (service as any).prisma.store.findFirst.mockResolvedValue(null);
    await expect(service.bind(10, 's_missing')).rejects.toMatchObject({
      errorCode: 'WECOM_DEPT_MAPPING_STORE_NOT_FOUND',
    });
  });

  it('并发抢绑（updateMany count=0）→ 已绑定报错', async () => {
    const { service, updateMany } = createCtx({
      depts: [{ deptId: 10, name: 'A', parentId: null, storeId: 's1', syncedAt: new Date() }],
      bindCount: 0,
    });
    await expect(service.bind(10, 's1')).rejects.toMatchObject({
      errorCode: 'WECOM_DEPT_MAPPING_ALREADY_BOUND',
    });
    expect(updateMany).toHaveBeenCalledWith({
      where: { deptId: 10, storeId: null },
      data: { storeId: 's1' },
    });
  });

  it('正常绑定走 storeId:null 条件写；解绑幂等（未绑定也成功）', async () => {
    const { service, updateMany } = createCtx({ depts: [], bindCount: 1 });
    await service.bind(10, 's1');
    expect(updateMany).toHaveBeenCalledWith({
      where: { deptId: 10, storeId: null },
      data: { storeId: 's1' },
    });
    await expect(service.unbind(10)).resolves.toBeUndefined();
    expect(updateMany).toHaveBeenLastCalledWith({ where: { deptId: 10 }, data: { storeId: null } });
  });
});
