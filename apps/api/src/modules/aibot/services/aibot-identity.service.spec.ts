import { describe, expect, it, vi } from 'vitest';
import { AibotIdentityService, AIBOT_UNBOUND_MESSAGE } from './aibot-identity.service';

/**
 * 身份闸门单测 —— 这是全店数据的安全边界，必须覆盖四种结局：
 * 已绑定+有权限 / 未绑定 / 账号停用 / 权限不足。
 */

function makeIdentity(admin: unknown) {
  const prisma: any = {
    admin: { findUnique: vi.fn().mockResolvedValue(admin) },
  };
  const svc = new AibotIdentityService(prisma);
  (svc as any).logger = { log: vi.fn(), warn: vi.fn() };
  return { svc, prisma };
}

/** 构造带角色的 admin 行（形状对齐 Prisma include 结果） */
function adminRow(opts: {
  isActive?: boolean;
  deletedAt?: Date | null;
  permissionKeys?: string[];
  roleSlug?: string;
}) {
  const permissionKeys = opts.permissionKeys ?? ['agentchat:read'];
  return {
    id: 'admin_1',
    username: 'xinnix',
    firstName: '辛那克斯',
    lastName: null,
    isActive: opts.isActive ?? true,
    deletedAt: opts.deletedAt ?? null,
    roles: [
      {
        role: {
          slug: opts.roleSlug ?? 'admin',
          permissions: permissionKeys.map((k) => {
            const [resource, action] = k.split(':');
            return { permission: { resource, action } };
          }),
        },
      },
    ],
  };
}

describe('AibotIdentityService.resolve', () => {
  it('已绑定 + 有 agentchat:read → 放行并带出展示名', async () => {
    const { svc, prisma } = makeIdentity(adminRow({}));
    const r = await svc.resolve('xinnix');

    expect(r.ok).toBe(true);
    expect(r.admin?.id).toBe('admin_1');
    expect(r.admin?.wecomUserid).toBe('xinnix');
    expect(r.admin?.displayName).toBe('辛那克斯');
    // 按 wecomUserid 精确查
    expect(prisma.admin.findUnique.mock.calls[0][0].where).toEqual({ wecomUserid: 'xinnix' });
  });

  it('未绑定 → 拒绝并给出绑定引导', async () => {
    const { svc } = makeIdentity(null);
    const r = await svc.resolve('stranger');

    expect(r.ok).toBe(false);
    expect(r.reason).toBe('unbound');
    expect(r.message).toBe(AIBOT_UNBOUND_MESSAGE);
    expect(r.message).toContain('企微 userid');
  });

  it('空 userid → 拒绝（不查库）', async () => {
    const { svc, prisma } = makeIdentity(adminRow({}));
    const r = await svc.resolve('   ');
    expect(r.ok).toBe(false);
    expect(prisma.admin.findUnique).not.toHaveBeenCalled();
  });

  it('账号停用 → 拒绝（原因 disabled）', async () => {
    const { svc } = makeIdentity(adminRow({ isActive: false }));
    const r = await svc.resolve('xinnix');
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('disabled');
  });

  it('软删除账号 → 按未绑定处理（不泄漏账号存在性）', async () => {
    const { svc } = makeIdentity(adminRow({ deletedAt: new Date() }));
    const r = await svc.resolve('xinnix');
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('unbound');
  });

  it('有账号但缺 agentchat:read → 拒绝（原因 forbidden）', async () => {
    const { svc } = makeIdentity(adminRow({ permissionKeys: ['menu:orders'] }));
    const r = await svc.resolve('xinnix');
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('forbidden');
    expect(r.message).toContain('经营洞察助手');
  });

  it('super_admin 角色无需显式权限即放行（hasSuperAdminRole 短路）', async () => {
    const { svc } = makeIdentity(adminRow({ permissionKeys: [], roleSlug: 'super_admin' }));
    const r = await svc.resolve('xinnix');
    expect(r.ok).toBe(true);
  });

  it('无 firstName/lastName 时回落 username 作展示名', async () => {
    const row: any = adminRow({});
    row.firstName = null;
    row.lastName = null;
    const { svc } = makeIdentity(row);
    const r = await svc.resolve('xinnix');
    expect(r.admin?.displayName).toBe('xinnix');
  });

  it('数据库异常 → 拒绝而非放行（fail-closed）', async () => {
    const prisma: any = {
      admin: { findUnique: vi.fn().mockRejectedValue(new Error('db down')) },
    };
    const svc = new AibotIdentityService(prisma);
    (svc as any).logger = { log: vi.fn(), warn: vi.fn() };

    const r = await svc.resolve('xinnix');
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('unbound');
  });
});
