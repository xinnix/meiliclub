import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Optional,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { CurrentUser } from '../../auth/decorators/decorators';
import { MallService } from '../services/mall.service';
import { CouponService } from '../services/coupon.service';
import { CartService } from '../services/cart.service';
import { CouponGrantService } from '../../coupon/services/coupon-grant.service';
import { PointsNoticeService } from '../../points/services/points-notice.service';
import { BeauticianGuideService } from '../../channel/services/beautician-guide.service';

/**
 * 用户端商城 REST（小程序专用，user JWT）。
 * 商品列表/详情复用现有公开端点 /api/products/active 与 /api/products/:slug，
 * 这里只承载需要登录的部分：地址、购物车、订单、支付。
 */
@Controller('mall')
@UseGuards(JwtAuthGuard)
export class MallController {
  constructor(
    private readonly mallService: MallService,
    private readonly couponService: CouponService,
    private readonly cartService: CartService,
    private readonly couponGrantService: CouponGrantService,
    private readonly pointsNoticeService: PointsNoticeService,
    @Optional() private readonly beauticianGuideService?: BeauticianGuideService,
  ) {}

  // ─── 收货地址 ────────────────────────────────────────────────

  @Get('addresses')
  listAddresses(@CurrentUser('id') userId: string) {
    return this.mallService.listAddresses(userId);
  }

  @Post('addresses')
  createAddress(@CurrentUser('id') userId: string, @Body() body: unknown) {
    return this.mallService.createAddress(userId, body);
  }

  @Put('addresses/:id')
  updateAddress(@CurrentUser('id') userId: string, @Param('id') id: string, @Body() body: unknown) {
    return this.mallService.updateAddress(userId, id, body);
  }

  @Delete('addresses/:id')
  deleteAddress(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.mallService.deleteAddress(userId, id);
  }

  // ─── 购物车 ──────────────────────────────────────────────────

  @Get('cart')
  listCart(@CurrentUser('id') userId: string) {
    return this.cartService.list(userId);
  }

  @Post('cart')
  addToCart(@CurrentUser('id') userId: string, @Body() body: unknown) {
    return this.cartService.add(userId, body);
  }

  @Delete('cart')
  clearCart(@CurrentUser('id') userId: string) {
    return this.cartService.clear(userId);
  }

  @Put('cart/:id')
  updateCartQuantity(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.cartService.updateQuantity(userId, id, body);
  }

  @Delete('cart/:id')
  removeCartItem(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.cartService.remove(userId, id);
  }

  // ─── 订单 ────────────────────────────────────────────────────

  @Post('orders')
  createOrder(@CurrentUser('id') userId: string, @Body() body: unknown) {
    return this.mallService.createOrder(userId, body);
  }

  /** 下单可用商城抵扣券预览与最佳推荐 */
  @Post('orders/preview-coupons')
  previewOrderCoupons(@CurrentUser('id') userId: string, @Body() body: unknown) {
    return this.mallService.previewOrderCoupons(userId, body);
  }

  @Get('orders')
  listOrders(
    @CurrentUser('id') userId: string,
    @Query() query: { page?: string; limit?: string; status?: string; source?: string },
  ) {
    return this.mallService.listOrders(userId, query);
  }

  @Get('orders/:orderNo')
  getOrder(@CurrentUser('id') userId: string, @Param('orderNo') orderNo: string) {
    return this.mallService.getOrder(userId, orderNo);
  }

  /** 购后引导加美容师企微：按订单快照/绑定判定是否未加该美容师企微，返回个人活码/插件或门店活码兜底 */
  @Get('orders/:orderNo/beautician-guide')
  getOrderBeauticianGuide(
    @CurrentUser('id') userId: string,
    @Param('orderNo') orderNo: string,
    @Headers('x-client-host') host?: string,
  ) {
    if (!this.beauticianGuideService) {
      return {
        shouldGuide: false,
        alreadyAdded: false,
        targetType: null,
        storeName: null,
        staff: null,
        delivery: null,
      };
    }
    return this.beauticianGuideService.getOrderBeauticianGuide(userId, orderNo, host);
  }

  /** KF 卡片落地：PENDING 无主单绑定当前用户（幂等，他人已领返回 403） */
  @Post('orders/:orderNo/claim')
  claimOrder(@CurrentUser('id') userId: string, @Param('orderNo') orderNo: string) {
    return this.mallService.claimOrder(userId, orderNo);
  }

  /** 确认收货：微信支付单经 get_order 复核（前端在 wx.openBusinessView 组件确认后调用） */
  @Post('orders/:orderNo/confirm-receipt')
  confirmReceipt(@CurrentUser('id') userId: string, @Param('orderNo') orderNo: string) {
    return this.mallService.confirmReceipt(userId, orderNo);
  }

  /** 用户直接取消订单：PENDING 未支付单直接取消回补库存/退券；未核销 STORE_COUPON 取消回待选门店 */
  @Post('orders/:orderNo/cancel')
  cancelOrder(
    @CurrentUser('id') userId: string,
    @Param('orderNo') orderNo: string,
    @Body() body?: { reason?: string },
  ) {
    return this.mallService.cancelOrder(userId, orderNo, body?.reason);
  }

  /** 用户提交售后/退款申请（PAID / SHIPPED / COMPLETED，管理员审核后执行退款或 0 元取消） */
  @Post('orders/:orderNo/refund-request')
  submitRefundRequest(
    @CurrentUser('id') userId: string,
    @Param('orderNo') orderNo: string,
    @Body() body: unknown,
  ) {
    return this.mallService.submitRefundRequest(userId, orderNo, body);
  }

  // ─── 支付 ────────────────────────────────────────────────────

  @Post('orders/:orderNo/prepay')
  prepay(@CurrentUser('id') userId: string, @Param('orderNo') orderNo: string) {
    return this.mallService.prepay(userId, orderNo);
  }

  // ─── 兑换卡（M4）──────────────────────────────────────────────

  /** 兑换卡详情（落地页渲染） */
  @Get('coupons/:token')
  couponDetail(@Param('token') token: string) {
    return this.couponService.getByToken(token);
  }

  /** 我的兑换卡列表（营销发放归属 + 企微侧兑换绑定） */
  @Get('coupons')
  listMyCoupons(@CurrentUser('id') userId: string) {
    return this.couponService.listForUser(userId);
  }

  /** 确认兑换：建 0 元订单 */
  @Post('coupons/:token/redeem')
  redeemCoupon(
    @CurrentUser('id') userId: string,
    @Param('token') token: string,
    @Body('addressId') addressId: string,
  ) {
    if (!addressId) throw new BadRequestException('缺少 addressId');
    return this.couponService.redeem(token, userId, addressId);
  }

  // ─── 待领取券（CouponGrant，item 35「不领不入账」）──────────────

  /** 我的待领取列表（后端已过滤未过期未领取，创建时间倒序） */
  @Get('coupon-grants/pending')
  listPendingGrants(@CurrentUser('id') userId: string) {
    return this.couponGrantService.pending(userId);
  }

  /** 领取入账：绑 claimedUserId + 发放单置 CLAIMED（幂等） */
  @Post('coupon-grants/:id/claim')
  claimGrant(@CurrentUser('id') userId: string, @Param('id') grantId: string) {
    return this.couponGrantService.claim(userId, grantId);
  }

  /** 弹窗展示回执（PENDING→POPPED、displayCount 累计） */
  @Post('coupon-grants/:id/displayed')
  displayedGrant(@CurrentUser('id') userId: string, @Param('id') grantId: string) {
    return this.couponGrantService.displayed(grantId, userId);
  }

  // ─── 积分到账通知（PointsNotice，二期 item 43）─────────────────

  /** 我的待展示列表（touchStatus=PENDING，创建时间倒序；delta/reason 取积分流水） */
  @Get('points-notices/pending')
  listPendingPointsNotices(@CurrentUser('id') userId: string) {
    return this.pointsNoticeService.pending(userId);
  }

  /** 展示回执：PENDING→DISPLAYED（幂等） */
  @Post('points-notices/:id/displayed')
  displayedPointsNotice(@CurrentUser('id') userId: string, @Param('id') noticeId: string) {
    return this.pointsNoticeService.displayed(noticeId, userId);
  }
}
