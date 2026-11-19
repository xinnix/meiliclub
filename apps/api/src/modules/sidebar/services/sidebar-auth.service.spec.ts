import { describe, expect, it, vi } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import { SidebarAuthService } from './sidebar-auth.service';

function makeDeps(opts: { employee?: { id: string } | null; cached?: string | null }) {
  const prisma = {
    employee: {
      findFirst: vi.fn(async () => opts.employee ?? null),
    },
  } as any;
  const redis = {
    get: vi.fn(async () => opts.cached ?? null),
    set: vi.fn(async () => undefined),
  } as any;
  const settings = { get: vi.fn(() => undefined) } as any;
  const wecomApi = {} as any;
  const service = new SidebarAuthService(prisma, settings, wecomApi, redis);
  return { service, prisma, redis };
}

describe('SidebarAuthService 在职员工资格校验（白名单退役后）', () => {
  it('isActive 在职员工：放行', async () => {
    const { service } = makeDeps({ employee: { id: 'e1' } });
    expect(await service.isAllowedEmployee('zhangsan')).toBe(true);
    await expect(service.assertSidebarAccess('zhangsan')).resolves.toBeUndefined();
  });

  it('钉死退役语义：曾列在 memberUserids 但员工表无记录 → 拒绝（fail-closed）', async () => {
    const { service } = makeDeps({ employee: null });
    expect(await service.isAllowedEmployee('legacy-whitelist-user')).toBe(false);
    await expect(service.assertSidebarAccess('legacy-whitelist-user')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('员工已被下线（isActive=false 命中不到）→ 拒绝', async () => {
    const { service } = makeDeps({ employee: null });
    await expect(service.assertSidebarAccess('offline-user')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it("Redis 缓存命中 '1'：直接放行，不查 DB", async () => {
    const { service, prisma } = makeDeps({ cached: '1', employee: null });
    expect(await service.isAllowedEmployee('zhangsan')).toBe(true);
    expect(prisma.employee.findFirst).not.toHaveBeenCalled();
  });

  it("Redis 缓存命中 '0'：直接拒绝，不查 DB", async () => {
    const { service, prisma } = makeDeps({ cached: '0', employee: { id: 'e1' } });
    expect(await service.isAllowedEmployee('zhangsan')).toBe(false);
    expect(prisma.employee.findFirst).not.toHaveBeenCalled();
  });

  it("查询结果写缓存（放行='1'）", async () => {
    const { service, redis } = makeDeps({ employee: { id: 'e1' } });
    await service.isAllowedEmployee('zhangsan');
    expect(redis.set).toHaveBeenCalledWith('sidebar:employee-allowed:zhangsan', '1', 60_000);
  });
});
