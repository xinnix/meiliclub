import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as jwt from 'jsonwebtoken';
import { UnauthorizedException } from '@nestjs/common';
import { JWT_DEV_FALLBACK_SECRET } from '../../../shared/jwt-fallback';
import { StaffJwtGuard } from './staff-jwt.guard';
import { STAFF_TICKET_KEY_SUFFIX } from '@meiliclub/shared';

/**
 * StaffJwtGuard 隔离性测试：admin/user 型 token 全拒、员工会话放行并挂载身份、
 * 影子停用拒绝。票 → 会话的签发在 staff-session.service.spec 覆盖。
 */
describe('StaffJwtGuard', () => {
  const SECRET = process.env.JWT_SECRET || JWT_DEV_FALLBACK_SECRET;

  function signSession(payload: Record<string, unknown>): string {
    return jwt.sign(payload, SECRET, { algorithm: 'HS256', expiresIn: '5m' });
  }

  function buildGuard(shadow: Record<string, unknown> | null) {
    const getSessionAccount = vi.fn().mockResolvedValue(shadow);
    const guard = new StaffJwtGuard({ getSessionAccount } as any);
    const request: any = { headers: {} };
    const ctx = { switchToHttp: () => ({ getRequest: () => request }) };
    return { guard, request, ctx, getSessionAccount };
  }

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('员工会话 → 放行并挂载 request.staff（staffExtId 来自会话，identities 来自影子）', async () => {
    const token = signSession({
      sub: 'acct_1',
      type: 'staff',
      tier: 'STORE',
      dealerId: 88,
      staffExtId: 12,
    });
    const { guard, request, ctx } = buildGuard({
      id: 'acct_1',
      isActive: true,
      name: '张小丽',
      identities: ['expert'],
    });
    request.headers.authorization = `Bearer ${token}`;
    await expect(guard.canActivate(ctx as any)).resolves.toBe(true);
    expect(request.staff).toMatchObject({
      accountId: 'acct_1',
      staffExtId: 12,
      scope: 'STORE',
      dealerId: 88,
      name: '张小丽',
      identities: ['expert'],
    });
  });

  it('admin 型 token → 401（不查 Admin 表，直接拒绝）', async () => {
    const token = signSession({ sub: 'admin_1', type: 'admin' });
    const { guard, request, ctx } = buildGuard({ isActive: true });
    request.headers.authorization = `Bearer ${token}`;
    await expect(guard.canActivate(ctx as any)).rejects.toThrow(UnauthorizedException);
  });

  it('user 型 token → 401', async () => {
    const token = signSession({ sub: 'user_1', type: 'user' });
    const { guard, request, ctx } = buildGuard({ isActive: true });
    request.headers.authorization = `Bearer ${token}`;
    await expect(guard.canActivate(ctx as any)).rejects.toThrow(UnauthorizedException);
  });

  it('缺 Bearer / 垃圾 token → 401', async () => {
    const { guard, request, ctx } = buildGuard({ isActive: true });
    await expect(guard.canActivate(ctx as any)).rejects.toThrow(UnauthorizedException);
    request.headers.authorization = 'Bearer not-a-jwt';
    await expect(guard.canActivate(ctx as any)).rejects.toThrow(UnauthorizedException);
  });

  it('影子停用 → 401「账号已停用」（getSessionAccount 契约：停用返回 null）', async () => {
    const token = signSession({
      sub: 'acct_1',
      type: 'staff',
      tier: 'STORE',
      dealerId: 88,
      staffExtId: 12,
    });
    const { guard, request, ctx } = buildGuard(null);
    request.headers.authorization = `Bearer ${token}`;
    await expect(guard.canActivate(ctx as any)).rejects.toThrow('账号已停用，请联系管理员');
  });

  it('一物一码员工票（type 缺失的 ticket）直接拿到员工接口 → 401（票≠会话，必须先 exchange）', async () => {
    // 票没有 type:'staff' 会话字段，域也不同（appSecret|staff-ticket:v1）——两把钥匙互不通用
    const ticket = jwt.sign(
      { v: 1, iss: 'luolifen-itemcode', aud: 'app', jti: 'j', iat: 1, exp: 2 },
      'secret|' + STAFF_TICKET_KEY_SUFFIX,
    );
    const { guard, request, ctx } = buildGuard({ isActive: true });
    request.headers.authorization = `Bearer ${ticket}`;
    await expect(guard.canActivate(ctx as any)).rejects.toThrow(UnauthorizedException);
  });
});

/** jwt.strategy 的 staff 型显式拒绝（拆分方案 §3.4 双向隔离的另一半） */
describe('JwtStrategy.validate 对 staff 型', () => {
  it('显式 401，不落到 Admin 表查询', async () => {
    const { JwtStrategy } = await import('../../auth/services/jwt.strategy');
    const strategy = new JwtStrategy({
      admin: { findUnique: vi.fn() },
      user: { findUnique: vi.fn() },
    } as any);
    await expect(strategy.validate({ sub: 'acct_1', type: 'staff' })).rejects.toThrow(
      UnauthorizedException,
    );
  });
});
