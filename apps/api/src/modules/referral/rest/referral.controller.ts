import { BadRequestException, Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { ReferralBindSchema } from '@meiliclub/shared';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { CurrentUser } from '../../auth/decorators/decorators';
import { ReferralService } from '../services/referral.service';

/** zod 校验失败 → 400，把第一条 issue 转成可读信息（同 points.controller 范式） */
function parseOrBadRequest<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.join('.');
    throw new BadRequestException(
      path ? `${path}: ${issue.message}` : issue?.message || '参数错误',
    );
  }
  return result.data;
}

/**
 * 用户端推荐裂变 REST（小程序专用，user JWT）。
 * 归因/查询只碰 ReferralRelation 与本人数据；发奖由营销策略引擎异步执行，不在此链路。
 */
@Controller('referral')
@UseGuards(JwtAuthGuard)
export class ReferralController {
  constructor(private readonly referralService: ReferralService) {}

  /** 推荐页总览：我的推荐码 + 双方奖励配置 + 统计 + 最近完成 */
  @Get('overview')
  getOverview(@CurrentUser('id') userId: string) {
    return this.referralService.getOverview(userId);
  }

  /** 我的推荐列表（推荐人视角） */
  @Get('my-referrals')
  listMyReferrals(
    @CurrentUser('id') userId: string,
    @Query() query: { page?: string; pageSize?: string },
  ) {
    return this.referralService.listMyReferrals(
      userId,
      Number.parseInt(query.page || '', 10) || 1,
      Number.parseInt(query.pageSize || '', 10) || 20,
    );
  }

  /** 绑定推荐码（登录后提交；分享路径 ?ref= 解析值） */
  @Post('bind')
  async bind(@CurrentUser('id') userId: string, @Body() body: unknown) {
    const data = parseOrBadRequest(ReferralBindSchema, body);
    return this.referralService.bind(userId, data);
  }
}
