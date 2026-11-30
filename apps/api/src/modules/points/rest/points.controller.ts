import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { CreateRedeemSchema } from '@meiliclub/shared';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { CurrentUser } from '../../auth/decorators/decorators';
import { GiftService } from '../services/gift.service';
import { PointsService } from '../services/points.service';

/** zod 校验失败 → 400，把第一条 issue 转成可读信息（同 mall.service 范式） */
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
 * 用户端积分 REST（小程序专用，user JWT）。
 * 积分/等级取自用户名下所有 Contact 的聚合（见 PointsService.getSummaryForUser）。
 */
@Controller('points')
@UseGuards(JwtAuthGuard)
export class PointsController {
  constructor(
    private readonly pointsService: PointsService,
    private readonly giftService: GiftService,
  ) {}

  /** 积分余额 + 等级 + 下一等级进度 */
  @Get('summary')
  getSummary(@CurrentUser('id') userId: string) {
    return this.pointsService.getSummaryForUser(userId);
  }

  @Get('ledger')
  listLedger(
    @CurrentUser('id') userId: string,
    @Query() query: { page?: string; limit?: string; reasonCode?: string },
  ) {
    return this.pointsService.listLedgerForUser(userId, {
      page: Number.parseInt(query.page || '', 10) || undefined,
      limit: Number.parseInt(query.limit || '', 10) || undefined,
      reasonCode: query.reasonCode,
    });
  }

  /** 积分兑换（邮寄实物）：余额不足/库存不足/地址无效 → 400 */
  @Post('redeem')
  async redeem(@CurrentUser('id') userId: string, @Body() body: unknown) {
    const data = parseOrBadRequest(CreateRedeemSchema, body);
    try {
      return await this.giftService.redeem(userId, data);
    } catch (error: any) {
      // 编排内的业务校验错误（礼品下架/余额不足/库存不足）以 400 返回
      if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
      throw new BadRequestException(error.message);
    }
  }

  @Get('redeem-orders')
  listRedeemOrders(
    @CurrentUser('id') userId: string,
    @Query() query: { page?: string; limit?: string },
  ) {
    return this.giftService.listRedeemOrders(userId, query);
  }
}
