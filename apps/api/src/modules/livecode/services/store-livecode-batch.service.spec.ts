import { describe, expect, it, vi } from 'vitest';
import { StoreLiveCodeBatchService } from './store-livecode-batch.service';

/** 门店活码批量：员工汇总去重（PAIRING 优先）、分桶、幂等执行、绑定冲突回滚 */
function createCtx(opts: {
  stores?: any[];
  deptRows?: any[];
  staffPaired?: any[];
  deptEmployees?: any[];
  credential?: boolean;
}) {
  const createWithWecom = vi.fn(async ({ name }: any) => ({
    id: `lc_${name}`,
    contactWayConfigId: 'cfg_real',
  }));
  const updateMany = vi.fn(async ({ where }: any) =>
    where.liveCodeId === null ? { count: 1 } : { count: 0 },
  );
  const prisma: any = {
    store: { findMany: vi.fn(async () => opts.stores ?? []) },
    wecomDepartment: { findMany: vi.fn(async () => opts.deptRows ?? []) },
    storeStaff: { findMany: vi.fn(async () => opts.staffPaired ?? []) },
    employee: { findMany: vi.fn(async () => opts.deptEmployees ?? []) },
    liveCode: { delete: vi.fn(async () => ({})) },
    store_: undefined,
  };
  // store.updateMany（绑定）挂在 store 上
  prisma.store.updateMany = updateMany;
  const settings: any = {
    get: vi.fn((key: string) =>
      opts.credential === false ? '' : key === 'WX_WORK_CORP_ID' ? 'corp' : 'secret',
    ),
  };
  const wecomApi: any = {
    getAccessToken: vi.fn(async () => 't'),
    delContactWay: vi.fn(async () => ({})),
  };
  const liveCodeService: any = { createWithWecom };
  const service = new StoreLiveCodeBatchService(prisma, settings, wecomApi, liveCodeService);
  return { service, createWithWecom, updateMany, wecomApi, prisma };
}

describe('StoreLiveCodeBatchService.preflight', () => {
  it('员工 = StoreStaff 配对 ∪ 部门映射，去重且 PAIRING 优先；停用员工过滤', async () => {
    const { service } = createCtx({
      stores: [{ id: 's1', name: '滨江店', liveCodeId: null }],
      deptRows: [{ deptId: 10, name: '滨江部门', storeId: 's1' }],
      staffPaired: [
        {
          employee: { id: 'e1', name: '配对员工', wecomUserid: 'w1', isActive: true },
        },
        {
          employee: { id: 'e3', name: '停用配对', wecomUserid: 'w3', isActive: false },
        },
      ],
      deptEmployees: [
        { id: 'e1', name: '配对员工', wecomUserid: 'w1' }, // 与配对重复 → DEPT 不覆盖
        { id: 'e2', name: '部门员工', wecomUserid: 'w2' },
      ],
    });
    const report = await service.preflight();
    expect(report.credentialReady).toBe(true);
    expect(report.toCreate).toHaveLength(1);
    const bucket = report.toCreate[0];
    expect(bucket.deptNames).toEqual(['滨江部门']);
    expect(bucket.employees).toHaveLength(2);
    expect(bucket.employees[0]).toMatchObject({ employeeId: 'e1', source: 'PAIRING' });
    expect(bucket.employees[1]).toMatchObject({ employeeId: 'e2', source: 'DEPT' });
  });

  it('分桶：已绑定跳过；无映射无配对 NO_MAPPING；有映射无员工 MAPPED_NO_EMPLOYEE', async () => {
    const { service } = createCtx({
      stores: [
        { id: 's1', name: '已绑店', liveCodeId: 'lc_x', liveCode: { qrUrl: 'https://qr/s1' } },
        { id: 's2', name: '裸店', liveCodeId: null },
        { id: 's3', name: '空部门店', liveCodeId: null },
      ],
      deptRows: [{ deptId: 10, name: '空部门', storeId: 's3' }],
      staffPaired: [],
      deptEmployees: [],
    });
    const report = await service.preflight();
    expect(report.toCreate).toHaveLength(0);
    expect(report.skippedBound.map((s) => s.storeId)).toEqual(['s1']);
    expect(report.skippedBound[0].qrUrl).toBe('https://qr/s1');
    const reasons = Object.fromEntries(report.missingEmployees.map((m) => [m.storeId, m.reason]));
    expect(reasons['s2']).toBe('NO_MAPPING');
    expect(reasons['s3']).toBe('MAPPED_NO_EMPLOYEE');
  });

  it('凭证未配置：credentialReady=false', async () => {
    const { service } = createCtx({ credential: false, stores: [] });
    expect((await service.preflight()).credentialReady).toBe(false);
  });
});

describe('StoreLiveCodeBatchService.execute', () => {
  it('生成活码并以条件写绑定；成员 wecomUserid 传给 createWithWecom', async () => {
    const { service, createWithWecom, updateMany } = createCtx({
      stores: [{ id: 's1', name: '滨江店', liveCodeId: null }],
      staffPaired: [{ employee: { id: 'e1', name: 'A', wecomUserid: 'w1', isActive: true } }],
    });
    const result = await service.execute('admin1');
    expect(result).toEqual({ created: 1, failed: [] });
    expect(createWithWecom).toHaveBeenCalledWith(
      expect.objectContaining({
        name: '滨江店·门店活码',
        memberUserids: ['w1'],
      }),
      'admin1',
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 's1', liveCodeId: null },
      data: { liveCodeId: 'lc_滨江店·门店活码' },
    });
  });

  it('绑定冲突（并发下已被手工绑定）→ 回滚企微配置与本地行，记入 failed', async () => {
    const { service, createWithWecom, updateMany, wecomApi, prisma } = createCtx({
      stores: [{ id: 's1', name: '滨江店', liveCodeId: null }],
      staffPaired: [{ employee: { id: 'e1', name: 'A', wecomUserid: 'w1', isActive: true } }],
    });
    updateMany.mockResolvedValue({ count: 0 }); // 模拟并发抢绑

    const result = await service.execute();
    expect(result.created).toBe(0);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].reason).toContain('绑定冲突');
    expect(wecomApi.delContactWay).toHaveBeenCalledWith('t', 'cfg_real');
    expect(prisma.liveCode.delete).toHaveBeenCalledWith({ where: { id: 'lc_滨江店·门店活码' } });
    void createWithWecom;
  });

  it('凭证未配置：直接抛错不空跑', async () => {
    const { service } = createCtx({ credential: false, stores: [] });
    await expect(service.execute()).rejects.toThrow('企微凭证未配置');
  });

  it('单店失败不中断整轮（其余门店继续生成）', async () => {
    const { service, createWithWecom } = createCtx({
      stores: [
        { id: 's1', name: '炸店', liveCodeId: null },
        { id: 's2', name: '正常店', liveCodeId: null },
      ],
      staffPaired: [{ employee: { id: 'e1', name: 'A', wecomUserid: 'w1', isActive: true } }],
    });
    // prisma 层按 storeId 查员工——两个店共用同一 storeStaff mock 会都命中；
    // 让第一家的 createWithWecom 抛错
    createWithWecom.mockImplementation(async ({ name }: any) => {
      if (name.startsWith('炸店')) throw new Error('企业微信 API 错误: fail (errcode: 81013)');
      return { id: `lc_${name}`, contactWayConfigId: 'cfg' };
    });

    const result = await service.execute();
    expect(result.created).toBe(1);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].storeName).toBe('炸店');
  });
});
