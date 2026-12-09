import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { JWT_DEV_FALLBACK_SECRET } from '../../../shared/jwt-fallback';
import { StaffSessionService } from '../services/staff-session.service';
import type { StaffIdentity } from '../staff.tokens';

/** 本仓会话载荷（staff-session.exchange 签发产物） */
interface StaffSessionPayload {
  sub: string;
  type: 'staff';
  tier: 'HQ' | 'DEALER' | 'STORE' | 'SELF';
  dealerId: number;
  staffExtId: number;
  exp: number;
}

/**
 * 员工会话守卫（拆分方案 §3.4）——只认 type:'staff' 的本仓会话。
 *
 * 不走 passport：通用 JwtStrategy.validate 对非 user 票一律按 admin 查表，
 * 员工票会误入该分支，必须显式隔离（staff_chat 等 /api/staff/* 接口专用）。
 * 每次请求做影子校验（60 秒缓存）：影子停用 → 401，员工在中台侧停用后最多
 * 60 秒 + 会话余量内被拒绝。
 */
@Injectable()
export class StaffJwtGuard implements CanActivate {
  constructor(private readonly staffSession: StaffSessionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const header: string | undefined = request.headers?.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('缺少登录凭据');
    }
    const token = header.slice('Bearer '.length).trim();

    let payload: StaffSessionPayload;
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET || JWT_DEV_FALLBACK_SECRET, {
        algorithms: ['HS256'],
      }) as StaffSessionPayload;
      if (decoded?.type !== 'staff' || !decoded.sub) {
        // admin/user 型 token 到员工接口：显式拒绝（jwt.strategy 对 staff 型反向拒绝，两向隔离）
        throw new UnauthorizedException('非员工会话');
      }
      payload = decoded;
    } catch (e) {
      if (e instanceof UnauthorizedException) throw e;
      throw new UnauthorizedException('会话无效或已过期，请重新进入');
    }

    // 影子校验（60 秒缓存；停用/不存在 → null）
    const row = await this.staffSession.getSessionAccount(payload.sub);
    if (!row) {
      throw new UnauthorizedException('账号已停用，请联系管理员');
    }

    request.staff = {
      accountId: payload.sub,
      staffExtId: payload.staffExtId,
      scope: payload.tier,
      dealerId: payload.dealerId,
      name: row.name,
      // P1：业务身份从影子记录带出（会话 JWT 不带 identities，影子是活源）
      identities: row.identities,
    } satisfies StaffIdentity;
    return true;
  }
}
