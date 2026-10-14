import { Controller, Get, UseGuards, Param, Query, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { CurrentUser } from '../../../modules/auth/decorators/decorators';

/**
 * 用户表按需暴露的字段白名单。
 * 绝不返回 passwordHash / sessionKey / unionid 等敏感列。
 */
const USER_SAFE_SELECT = {
  id: true,
  username: true,
  email: true,
  phone: true,
  avatar: true,
  nickname: true,
  isActive: true,
  lastLoginAt: true,
  pointsBalance: true,
  totalPaidFen: true,
  createdAt: true,
  updatedAt: true,
} as const;

interface RequestUser {
  id: string;
  permissions?: string[];
  roles?: { slug?: string }[];
}

@Controller('user')
export class UserController {
  constructor(private readonly prisma: PrismaService) {}

  /** 列表/详情属管理端数据面，拒绝小程序用户 JWT 跨用户枚举（照 external-order admin 断言先例） */
  private assertAdmin(user: RequestUser) {
    const allowed =
      user.roles?.some((r) => r?.slug === 'super_admin') || user.permissions?.includes('user:read');
    if (!allowed) throw new ForbiddenException('缺少用户读取权限');
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async getCurrentUser(@CurrentUser() currentUser: RequestUser) {
    const user = await this.prisma.user.findUnique({
      where: { id: currentUser.id },
      select: { ...USER_SAFE_SELECT, openid: true },
    });

    if (!user) {
      return {
        success: false,
        message: '用户不存在',
      };
    }

    return {
      success: true,
      data: user,
    };
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  async getUsers(@CurrentUser() currentUser: RequestUser, @Query() query: any) {
    this.assertAdmin(currentUser);

    const { page = 1, pageSize = 10, search, isActive } = query;

    const where: any = {};

    if (search) {
      where.OR = [
        { username: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (isActive !== undefined) {
      where.isActive = isActive === 'true';
    }

    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip: (Number(page) - 1) * Number(pageSize),
        take: Number(pageSize),
        orderBy: { createdAt: 'desc' },
        select: USER_SAFE_SELECT,
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      success: true,
      data: users,
      meta: {
        total,
        page: Number(page),
        pageSize: Number(pageSize),
        totalPages: Math.ceil(total / Number(pageSize)),
      },
    };
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  async getUserById(@CurrentUser() currentUser: RequestUser, @Param('id') id: string) {
    this.assertAdmin(currentUser);

    const user = await this.prisma.user.findUnique({
      where: { id },
      select: USER_SAFE_SELECT,
    });

    if (!user) {
      return {
        success: false,
        message: '用户不存在',
      };
    }

    return {
      success: true,
      data: user,
    };
  }
}
