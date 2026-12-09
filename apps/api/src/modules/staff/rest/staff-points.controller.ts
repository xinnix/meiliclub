import { BadRequestException, Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { StaffPointsLedgerQuerySchema, StaffRedeemSchema } from '@meiliclub/shared';
import { StaffJwtGuard } from '../guards/staff-jwt.guard';
import { Staff } from '../staff.tokens';
import type { StaffIdentity } from '../staff.tokens';
import { StaffPointsService } from '../services/staff-points.service';
import { GiftService } from '../../points/services/gift.service';

/** zod 校验失败 → 400（同 staff-tasks 范式；入参拒绝未声明字段） */
function parseOrBadRequest<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.join('.');
    throw new BadRequestException(
      path ? `${path}: ${issue.message}` : (issue?.message ?? '参数错误'),
    );
  }
  return result.data;
}

/**
 * 员工积分查询面（D5-A，拆分方案 §4.10）：/api/staff/points*，StaffJwtGuard 商城会话。
 * - GET /points          本人余额+账户（会话 identities[].type/extId 匹配，多身份并集；
 *                        无账户返 0+空列表）
 * - GET /points/ledger   明细分页（本人账户并集，时间倒序）
 * - GET /points/gifts    可兑换礼品目录（D5-B：复用顾客 gift 列表，员工钱包同目录）
 * - POST /points/redeem  员工钱包兑换（D5-B：纯积分礼品、STAFF 兑换单挂 staffExtId）
 * - GET /points/redeem-orders  本人员工兑换单（walletType=STAFF 按 staffExtId 归属）
 * 只出本人，不做店长/经销商层级汇总（§4.10 口径）；入参无身份键——
 * 查他人 extId 无入口（越权面收口在「没有参数」）；不回传手机号。
 */
@Controller('staff')
@UseGuards(StaffJwtGuard)
export class StaffPointsController {
  constructor(
    private readonly points: StaffPointsService,
    private readonly giftService: GiftService,
  ) {}

  @Get('points')
  summary(@Staff() staff: StaffIdentity) {
    return this.points.getSummary(staff);
  }

  @Get('points/ledger')
  ledger(@Staff() staff: StaffIdentity, @Query() query: unknown) {
    return this.points.listLedger(staff, parseOrBadRequest(StaffPointsLedgerQuerySchema, query));
  }

  /** 礼品目录：与顾客 /api/gifts 同源（§4.10「礼品目录共用」）；上架未删按 sort 升序 */
  @Get('points/gifts')
  gifts(@Query() query: { category?: string }) {
    return this.giftService.listActive({ category: query.category });
  }

  /** 员工钱包兑换：纯积分礼品、事务内余额校验即扣减、REDEEM 流水挂兑换单号幂等 */
  @Post('points/redeem')
  redeem(@Staff() staff: StaffIdentity, @Body() body: unknown) {
    const data = parseOrBadRequest(StaffRedeemSchema, body);
    return this.points.redeemGift(staff, data);
  }

  /** 本人员工兑换单（邮寄/状态跟踪与顾客单同表，仅 walletType=STAFF 范围） */
  @Get('points/redeem-orders')
  redeemOrders(@Staff() staff: StaffIdentity, @Query() query: { page?: string; limit?: string }) {
    return this.giftService.listRedeemOrdersForStaff(staff.staffExtId, query);
  }
}
