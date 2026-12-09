import { describe, expect, it } from 'vitest';
import { buildStaffTaskScopeWhere, withStaffTaskScope } from './staff-task-scope.service';
import type { StaffIdentity } from '../staff.tokens';

/** 范围过滤（D1 spec）：STORE/SELF 本店本人；DEALER/HQ 辖区；恒隔离 STAFFAPP */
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

describe('buildStaffTaskScopeWhere（员工端任务范围过滤）', () => {
  it('所有 tier 恒带 surface=STAFFAPP（企微侧栏任务隔离，陷阱 1）', () => {
    for (const scope of ['HQ', 'DEALER', 'STORE', 'SELF'] as const) {
      expect(buildStaffTaskScopeWhere(staff(scope))).toMatchObject({ surface: 'STAFFAPP' });
    }
  });

  it('HQ：辖区全量，不加额外范围条件', () => {
    expect(buildStaffTaskScopeWhere(staff('HQ'))).toEqual({ surface: 'STAFFAPP' });
  });

  it('DEALER：本级 dealerExternalId 或 dealerPath 链包含本级（本级 + 下级）', () => {
    expect(buildStaffTaskScopeWhere(staff('DEALER', { dealerId: 88 }))).toEqual({
      surface: 'STAFFAPP',
      OR: [{ dealerExternalId: 88 }, { dealerPath: { array_contains: [88] } }],
    });
  });

  it('STORE/SELF：本店本人（派给本人 / 美容师 / 无主本店任务三层 OR）', () => {
    const expected = {
      surface: 'STAFFAPP',
      OR: [
        { staffAccountId: 'acct_1' },
        { beauticianExternalId: 12 },
        {
          AND: [
            { OR: [{ dealerExternalId: 88 }, { dealerPath: { array_contains: [88] } }] },
            { staffAccountId: null, beauticianExternalId: null },
          ],
        },
      ],
    };
    expect(buildStaffTaskScopeWhere(staff('STORE'))).toEqual(expected);
    expect(buildStaffTaskScopeWhere(staff('SELF'))).toEqual(expected);
  });

  it('本人身份随会话变化（不同 accountId/staffExtId 不串范围）', () => {
    const where = buildStaffTaskScopeWhere(staff('SELF', { accountId: 'acct_2', staffExtId: 99 }));
    expect(where.OR).toContainEqual({ staffAccountId: 'acct_2' });
    expect(where.OR).toContainEqual({ beauticianExternalId: 99 });
  });

  it('withStaffTaskScope 用 AND 合并 status，不覆盖范围条件', () => {
    const where = withStaffTaskScope(staff('HQ'), { status: 'PENDING' });
    expect(where.AND).toEqual([{ surface: 'STAFFAPP' }, { status: 'PENDING' }]);
  });

  it('范围条件里不含客户端可传字段（scope 只来自会话）', () => {
    const where = buildStaffTaskScopeWhere(staff('DEALER'));
    expect(JSON.stringify(where)).not.toContain('clientDealerId');
  });
});
