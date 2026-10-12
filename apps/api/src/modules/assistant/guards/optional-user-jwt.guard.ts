import { Injectable } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/**
 * 可选登录守卫（S4 全仓首例 optional-auth）：无 token / 验签失败 → 匿名放行（request.user 为空）；
 * 携带有效 user JWT → 注入 request.user（JwtStrategy 原生支持 type==='user' 小程序 token）。
 * mall 助手：未登录允许商品知识问答（工具侧 bound:false 兜底），登录态解锁订单/积分/消费查询。
 */
@Injectable()
export class OptionalUserJwtAuthGuard extends AuthGuard('jwt') {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      await super.canActivate(context);
    } catch {
      // 匿名放行，不抛 401
    }
    return true;
  }

  handleRequest(err: any, user: any, _info: any, _context: ExecutionContext, _status?: any) {
    return user; // 失败也返回（undefined），由 service 按 userId 判定登录态
  }
}
