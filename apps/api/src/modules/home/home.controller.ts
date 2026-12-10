import { Controller, ForbiddenException, Get, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../../core/guards/jwt.guard';
import { CurrentUser } from '../auth/decorators/decorators';
import { HomeTipsService } from './home-tips.service';

/**
 * 小程序首页（今日一句兜底位，2026-12-10）。
 * /home/tips 必须登录（user JWT）——打分信号（肤质/偏好）是个人数据，
 * 未登录前端不调（品牌句兜底在客户端）。
 */
@Controller('home')
@UseGuards(JwtAuthGuard)
export class HomeController {
  constructor(private readonly tips: HomeTipsService) {}

  /** 护肤 tips 池：仅 ACTIVE，按肤质/季节/偏好打分取前 8；出参仅 {items:[{id,content}]} */
  @Get('tips')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  getTips(@CurrentUser() user: { id: string; type?: string }) {
    this.assertMiniappUser(user);
    return this.tips.getTipsForUser(user.id);
  }

  /** 数据隔离：user JWT 才能进（admin token 的 id 不在 users 表，直接 403 而不是脏查） */
  private assertMiniappUser(user: { id: string; type?: string }): void {
    if (user?.type !== 'user') throw new ForbiddenException('仅小程序用户可访问');
  }
}
