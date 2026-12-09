import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { StaffPointsLedgerQuerySchema } from '@meiliclub/shared';
import { StaffJwtGuard } from '../guards/staff-jwt.guard';
import { Staff } from '../staff.tokens';
import type { StaffIdentity } from '../staff.tokens';
import { StaffPointsService } from '../services/staff-points.service';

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
 * 只出本人，不做店长/经销商层级汇总（§4.10 口径）；入参无身份键——
 * 查他人 extId 无入口（越权面收口在「没有参数」）；不回传手机号。
 */
@Controller('staff')
@UseGuards(StaffJwtGuard)
export class StaffPointsController {
  constructor(private readonly points: StaffPointsService) {}

  @Get('points')
  summary(@Staff() staff: StaffIdentity) {
    return this.points.getSummary(staff);
  }

  @Get('points/ledger')
  ledger(@Staff() staff: StaffIdentity, @Query() query: unknown) {
    return this.points.listLedger(staff, parseOrBadRequest(StaffPointsLedgerQuerySchema, query));
  }
}
