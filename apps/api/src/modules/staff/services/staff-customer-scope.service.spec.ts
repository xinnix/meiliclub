import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  buildBindingScopeWhere,
  expandDealerSubtree,
  StaffCustomerScopeService,
} from './staff-customer-scope.service';
import type { StaffIdentity } from '../staff.tokens';

/** 「我的顾客」范围（M3-C spec）：四档 tier 绑定维度纯函数 + 企微归属并集 + 越界 404 */
function staff(scope: StaffIdentity['scope'], over: Partial<StaffIdentity> = {}): StaffIdentity {
  return {
    accountId: 'acct_1',
    staffExtId: 12,
    scope,
    dealerId: 88,
    name: '张小丽',
    identities: [],
    ...over,
  };
}

const MY_STORE = { id: 'ss_1', storeId: 'store_1', employeeId: 'emp_1' };

describe('buildBindingScopeWhere（绑定维度范围矩阵）', () => {
  it('HQ：全量（只过滤 ACTIVE，不加身份条件）', () => {
    expect(buildBindingScopeWhere(staff('HQ'), MY_STORE, [88, 99])).toEqual({ status: 'ACTIVE' });
  });

  it('DEALER：绑定店 dealerExternalId ∈ 辖区子树', () => {
    expect(buildBindingScopeWhere(staff('DEALER'), null, [88, 66, 77])).toEqual({
      status: 'ACTIVE',
      dealerExternalId: { in: [88, 66, 77] },
    });
  });

  it('DEALER 子树解析失败（null）→ 至少本级（fail-closed）', () => {
    expect(buildBindingScopeWhere(staff('DEALER'), null, null)).toEqual({
      status: 'ACTIVE',
      dealerExternalId: { in: [88] },
    });
  });

  it('STORE：绑定本人 ∪ 绑定本店', () => {
    expect(buildBindingScopeWhere(staff('STORE'), MY_STORE, null)).toEqual({
      status: 'ACTIVE',
      OR: [{ storeStaffId: 'ss_1' }, { storeId: 'store_1' }],
    });
  });

  it('SELF：同 STORE 口径（本人 ∪ 本店；拍板 3 并集维度①）', () => {
    expect(buildBindingScopeWhere(staff('SELF'), MY_STORE, null)).toEqual(
      buildBindingScopeWhere(staff('STORE'), MY_STORE, null),
    );
  });

  it('无门店员工身份（无 expert identity）→ 空条件恒假（不越权放大）', () => {
    expect(buildBindingScopeWhere(staff('SELF'), null, null)).toEqual({
      status: 'ACTIVE',
      OR: [],
    });
  });
});

describe('expandDealerSubtree（辖区子树展开）', () => {
  const dealers = [
    { externalId: 1, parentExternalId: null },
    { externalId: 55, parentExternalId: 1 },
    { externalId: 88, parentExternalId: 55 },
    { externalId: 66, parentExternalId: 55 },
    { externalId: 99, parentExternalId: 88 },
    { externalId: 200, parentExternalId: 300 }, // 无关节点
  ];

  it('本级 + 全部下级（多级展开）', () => {
    expect(expandDealerSubtree(dealers, 55).sort((a, b) => a - b)).toEqual([55, 66, 88, 99]);
  });

  it('根节点展开为全树', () => {
    expect(expandDealerSubtree(dealers, 1).sort((a, b) => a - b)).toEqual([1, 55, 66, 88, 99]);
  });
});

describe('StaffCustomerScopeService（企微归属并集 + 任务挂靠只读）', () => {
  function setup(
    over: {
      account?: { phone: string | null; identities: unknown } | null;
      bindings?: Array<{ userId: string }>;
      ownedContacts?: Array<{ userId: string | null }>;
      employees?: Array<{ id: string }>;
      taskHit?: { id: string } | null;
    } = {},
  ) {
    const prisma = {
      staffAccount: { findUnique: vi.fn(async () => over.account ?? null) },
      storeStaff: { findUnique: vi.fn(async () => MY_STORE) },
      dealer: { findMany: vi.fn(async () => []) },
      channelBinding: { findMany: vi.fn(async () => over.bindings ?? []) },
      employee: { findMany: vi.fn(async () => over.employees ?? []) },
      contact: { findMany: vi.fn(async () => over.ownedContacts ?? []) },
      copilotTask: { findFirst: vi.fn(async () => over.taskHit ?? null) },
    };
    const taskScope: any = { build: vi.fn(() => ({ surface: 'STAFFAPP' })) };
    const service = new StaffCustomerScopeService(prisma as any, taskScope);
    return { service, prisma, taskScope };
  }

  it('STORE：绑定维度 ∪ 手机号唯一命中 Employee 名下 Contact 的 userId（并集去重）', async () => {
    const { service, prisma } = setup({
      account: { phone: '13800000001', identities: [{ type: 'expert', extId: 301 }] },
      bindings: [{ userId: 'u_bind_1' }, { userId: 'u_bind_2' }],
      employees: [{ id: 'emp_1' }],
      ownedContacts: [{ userId: 'u_own_1' }, { userId: 'u_bind_1' }], // 去重命中
    });
    const scope = await service.resolveListScope(staff('STORE'));
    expect([...(scope.userIds as string[])].sort()).toEqual(['u_bind_1', 'u_bind_2', 'u_own_1']);
    // 绑定维度走 storeStaffId+storeId（我的门店员工身份桥接 expert extId → StoreStaff）
    expect((prisma.channelBinding.findMany as any).mock.calls[0][0].where.OR).toEqual([
      { storeStaffId: 'ss_1' },
      { storeId: 'store_1' },
    ]);
    // 归属维度走配对 Employee（StoreStaff.employeeId）+ 手机号唯一命中
    expect((prisma.contact.findMany as any).mock.calls[0][0].where.ownerEmployeeId).toEqual({
      in: ['emp_1'],
    });
  });

  it('手机号同号多员工（歧义）不猜——归属维度跳过（fail-closed）', async () => {
    const { service } = setup({
      account: { phone: '13800000001', identities: [] },
      employees: [{ id: 'emp_1' }, { id: 'emp_2' }],
      ownedContacts: [{ userId: 'u_own_1' }],
    });
    const scope = await service.resolveListScope(staff('SELF'));
    expect(scope.userIds).toEqual([]);
  });

  it('HQ 全量（userIds=null）', async () => {
    const { service } = setup();
    const scope = await service.resolveListScope(staff('HQ'));
    expect(scope.userIds).toBeNull();
  });

  it('范围外顾客：列表范围 ∪ 任务挂靠都不命中 → 404 不泄露存在性', async () => {
    const { service } = setup({
      account: { phone: '13800000001', identities: [{ type: 'expert', extId: 301 }] },
      bindings: [{ userId: 'u_bind_1' }],
      taskHit: null,
    });
    await expect(service.assertDetailAccess(staff('STORE'), 'u_other')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('范围外但有我的任务挂靠 → 详情放行（只读）', async () => {
    const { service, taskScope } = setup({
      account: { phone: null, identities: [] },
      bindings: [],
      taskHit: { id: 'task_9' },
    });
    await expect(service.assertDetailAccess(staff('SELF'), 'u_task_only')).resolves.toBeUndefined();
    expect(taskScope.build).toHaveBeenCalled();
  });

  it('HQ 详情直接放行', async () => {
    const { service } = setup();
    await expect(service.assertDetailAccess(staff('HQ'), 'u_any')).resolves.toBeUndefined();
  });
});
