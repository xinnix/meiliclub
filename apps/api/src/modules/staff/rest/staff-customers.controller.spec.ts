import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import { StaffCustomersController } from './staff-customers.controller';
import type { StaffCustomersService } from '../services/staff-customers.service';
import type { StaffIdentity } from '../staff.tokens';

/**
 * 路由契约测试：GET /staff/customers/by-external/:externalUserId 注册在 customers/:id 之前，
 * 段数不同不冲突；鉴权走控制器级 StaffJwtGuard（同其它员工端点）。
 */

const STAFF: StaffIdentity = {
  accountId: 'acc1',
  staffExtId: 11,
  scope: 'STORE',
  dealerId: 3,
  name: '张小丽',
  identities: [],
};

describe('StaffCustomersController', () => {
  it('by-external 路由路径/方法正确且声明在 customers/:id 之前', () => {
    const proto = StaffCustomersController.prototype as unknown as Record<string, unknown>;
    const byExternal = proto.byExternalContact as object;
    const detail = proto.detail as object;
    expect(Reflect.getMetadata(PATH_METADATA, byExternal)).toBe(
      'customers/by-external/:externalUserId',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, byExternal)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, detail)).toBe('customers/:id');

    const names = Object.getOwnPropertyNames(proto);
    expect(names.indexOf('byExternalContact')).toBeLessThan(names.indexOf('detail'));
  });

  it('by-external 透传 staff 与 externalUserId 到服务，返回 { userId }', async () => {
    const customers = {
      resolveByExternalUserId: vi.fn(async () => ({ userId: 'u_1' })),
    } as unknown as StaffCustomersService;
    const controller = new StaffCustomersController(customers);
    const res = await controller.byExternalContact(STAFF, 'wm_ext_1');
    expect(customers.resolveByExternalUserId).toHaveBeenCalledWith(STAFF, 'wm_ext_1');
    expect(res).toEqual({ userId: 'u_1' });
  });
});
