import { BadRequestException, Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { StaffFulfillOrderSchema } from '@meiliclub/shared';
import { StaffJwtGuard } from '../guards/staff-jwt.guard';
import { Staff } from '../staff.tokens';
import type { StaffIdentity } from '../staff.tokens';
import { StaffStoreVisitService } from '../services/staff-store-visit.service';

/** zod 校验失败 → 400（同 channel/mall 范式） */
function parseOrBadRequest<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data ?? {});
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
 * 员工端到店券核销（staffapp，StaffJwtGuard 会话；商城侧接口，不经一物一码转调）。
 *
 * - GET  /api/staff/orders/by-code/:token  扫码解析（验 HMAC → 订单摘要）
 * - POST /api/staff/orders/:id/fulfill     核销（范围校验 + 状态机幂等）
 */
@Controller('staff/orders')
@UseGuards(StaffJwtGuard)
export class StaffOrdersController {
  constructor(private readonly storeVisitService: StaffStoreVisitService) {}

  @Get('by-code/:token')
  getByCode(@Staff() staff: StaffIdentity, @Param('token') token: string) {
    return this.storeVisitService.getByCode(staff, token);
  }

  @Post(':id/fulfill')
  fulfill(@Staff() staff: StaffIdentity, @Param('id') id: string, @Body() body: unknown) {
    parseOrBadRequest(StaffFulfillOrderSchema, body);
    return this.storeVisitService.fulfill(staff, id);
  }
}
