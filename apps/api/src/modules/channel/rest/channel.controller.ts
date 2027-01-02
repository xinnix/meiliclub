import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Optional,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ChannelCouponTemplateListQuerySchema,
  ChannelStoreListQuerySchema,
  ClaimStoreCouponSchema,
  RebindChannelBindingSchema,
  SelectStoreForCouponSchema,
} from '@meiliclub/shared';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { CurrentUser } from '../../auth/decorators/decorators';
import { ChannelService } from '../services/channel.service';
import { ChannelBindingService } from '../services/channel-binding.service';
import { BeauticianGuideService } from '../services/beautician-guide.service';
import { StoreCouponClaimService } from '../services/store-coupon-claim.service';

/** zod 校验失败 → 400，把第一条 issue 转成可读信息（同 points/mall 范式） */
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
 * 渠道绑定（小程序，user JWT）：
 * - 门店列表（选店页）：距离升序 + 在册美容师数 + 名称/地址搜索
 * - 我的绑定：门店 + 美容师 + 换绑剩余次数 + 未加企微时下发美容师个人投递信息
 * - 换绑门店：12 个月内最多 2 次
 * - 到店券：可领列表 + 领取事务（选店 + 0 元到店单）
 */
@Controller('channel')
@UseGuards(JwtAuthGuard)
export class ChannelController {
  constructor(
    private readonly channelService: ChannelService,
    private readonly bindingService: ChannelBindingService,
    private readonly storeCouponClaimService: StoreCouponClaimService,
    @Optional() private readonly beauticianGuideService?: BeauticianGuideService,
  ) {}

  @Get('stores')
  listStores(@Query() query: Record<string, string>) {
    return this.channelService.listStores(parseOrBadRequest(ChannelStoreListQuerySchema, query));
  }

  @Get('binding')
  async getBinding(@CurrentUser('id') userId: string, @Headers('x-client-host') host?: string) {
    const result = await this.bindingService.getMine(userId);
    if (!this.beauticianGuideService) return result;
    return this.beauticianGuideService.enrichBindingForMine(userId, result, host);
  }

  @Post('binding/rebind')
  rebind(@CurrentUser('id') userId: string, @Body() body: unknown) {
    const data = parseOrBadRequest(RebindChannelBindingSchema, body);
    return this.bindingService.rebind(userId, data.storeId);
  }

  /** 跨店切换提示已读/关闭（清空待提示状态，只提示一次） */
  @Post('binding/switch-notice/ack')
  ackSwitchNotice(@CurrentUser('id') userId: string) {
    return this.bindingService.ackSwitchNotice(userId);
  }

  /** 可领到店券列表（已领满 perUserLimit 的过滤掉）；serviceItemId 可选：按到店项目预选 */
  @Get('coupon-templates')
  listClaimableCouponTemplates(
    @CurrentUser('id') userId: string,
    @Query() query: Record<string, string>,
  ) {
    const data = parseOrBadRequest(ChannelCouponTemplateListQuerySchema, query);
    return this.storeCouponClaimService.listClaimableTemplates(userId, data.serviceItemId);
  }

  /** 领取到店券：选店 + 绑定 + 0 元到店单（单事务幂等） */
  @Post('coupons/claim')
  claimCoupon(@CurrentUser('id') userId: string, @Body() body: unknown) {
    const data = parseOrBadRequest(ClaimStoreCouponSchema, body);
    return this.storeCouponClaimService.claim(userId, data);
  }

  /** 查询已入包到店券的选店上下文（模板信息、门店范围与适用服务项） */
  @Get('coupons/:couponId')
  getCouponForSelectStore(@CurrentUser('id') userId: string, @Param('couponId') couponId: string) {
    return this.storeCouponClaimService.getCouponForSelectStore(userId, couponId);
  }

  /** 已入包到店券选店激活：选门店 + 绑定 + 建 0 元到店单，严禁续期原 expireAt */
  @Post('coupons/:couponId/select-store')
  selectStoreForCoupon(
    @CurrentUser('id') userId: string,
    @Param('couponId') couponId: string,
    @Body() body: unknown,
  ) {
    const data = parseOrBadRequest(SelectStoreForCouponSchema, body);
    return this.storeCouponClaimService.selectStoreForCoupon(userId, couponId, data.storeId);
  }
}
