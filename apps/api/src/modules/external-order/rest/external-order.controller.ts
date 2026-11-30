import { BadRequestException, Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { RedeemExternalByOrderNoSchema } from '@meiliclub/shared';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { CurrentUser } from '../../auth/decorators/decorators';
import { ExternalOrderService } from '../services/external-order.service';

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
 * 用户端公域订单 REST（小程序专用，user JWT）。
 * 核销路径：输抖音父订单号（抖音 App 订单详情可复制）。
 */
@Controller('mall/external-orders')
@UseGuards(JwtAuthGuard)
export class ExternalOrderController {
  constructor(private readonly externalOrderService: ExternalOrderService) {}

  @Post('redeem')
  async redeem(@CurrentUser('id') userId: string, @Body() body: unknown) {
    const { parentOrderNo, channel } = parseOrBadRequest(RedeemExternalByOrderNoSchema, body);
    const result = await this.externalOrderService.redeemByOrderNo(userId, parentOrderNo, channel);
    return { success: true, data: result };
  }

  @Get()
  async listMine(
    @CurrentUser('id') userId: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const p = Math.max(1, Number.parseInt(page || '1', 10) || 1);
    const l = Math.min(50, Math.max(1, Number.parseInt(limit || '10', 10) || 10));
    const result = await this.externalOrderService.listMine(userId, p, l);
    return { success: true, data: result };
  }
}
