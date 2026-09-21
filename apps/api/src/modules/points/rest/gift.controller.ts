import { Controller, Get, Query } from '@nestjs/common';
import { GiftService } from '../services/gift.service';

/**
 * 礼品浏览（公开端点，游客可看）：与 /products/active 对称。
 * 兑换等需登录的操作在 PointsController。
 */
@Controller('gifts')
export class GiftController {
  constructor(private readonly giftService: GiftService) {}

  @Get()
  list(@Query() query: { page?: string; limit?: string; category?: string }) {
    return this.giftService.listActive(query);
  }
}
