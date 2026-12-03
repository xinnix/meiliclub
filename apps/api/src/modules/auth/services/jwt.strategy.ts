import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../../prisma/prisma.service';
import { JWT_DEV_FALLBACK_SECRET } from '../../../shared/jwt-fallback';

interface JwtPayload {
  sub: string;
  email: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly prisma: PrismaService) {
    const secret = process.env.JWT_SECRET || JWT_DEV_FALLBACK_SECRET;

    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  async validate(payload: any) {
    if (!payload || !payload.sub) {
      throw new UnauthorizedException('Invalid token payload');
    }

    const userType = payload.type || 'admin'; // 默认为 admin，兼容旧 token

    if (userType === 'staff') {
      // 员工会话只走 /api/staff/*（StaffJwtGuard）——通用校验显式拒绝，防员工票误入 admin/user 面
      throw new UnauthorizedException('员工会话请使用员工接口');
    }

    if (userType === 'user') {
      // 小程序用户：从 User 表查找
      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
      });

      if (!user) {
        // 401 而非 500：签名有效但用户已不在库（如 seed 重置），前端需清 token 重登
        throw new UnauthorizedException('用户不存在');
      }

      if (!user.isActive) {
        throw new UnauthorizedException('用户已被禁用');
      }

      return {
        id: user.id,
        email: user.email,
        username: user.username,
        type: 'user',
      };
    } else {
      // 管理端用户：从 Admin 表查找
      const admin = await this.prisma.admin.findUnique({
        where: { id: payload.sub },
        include: {
          roles: {
            include: {
              role: {
                include: {
                  permissions: {
                    include: {
                      permission: true,
                    },
                  },
                },
              },
            },
          },
        },
      });

      if (!admin) {
        throw new UnauthorizedException('管理员不存在');
      }

      if (!admin.isActive) {
        throw new UnauthorizedException('管理员已被禁用');
      }

      // 扁平化权限
      const permissions =
        admin.roles?.flatMap((ar: any) =>
          ar.role.permissions?.map(
            (rp: any) => `${rp.permission.resource}:${rp.permission.action}`,
          ),
        ) || [];

      return {
        id: admin.id,
        email: admin.email,
        username: admin.username,
        roles: admin.roles?.map((ar: any) => ar.role),
        permissions,
        type: 'admin',
      };
    }
  }
}
