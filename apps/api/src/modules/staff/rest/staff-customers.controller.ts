import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { StaffCustomerListQuerySchema, StaffCustomerMemoryCreateSchema } from '@meiliclub/shared';
import { StaffJwtGuard } from '../guards/staff-jwt.guard';
import { Staff } from '../staff.tokens';
import type { StaffIdentity } from '../staff.tokens';
import { StaffCustomersService } from '../services/staff-customers.service';

/** zod 校验失败 → 400（同 staff-info/staff-tasks 范式；入参拒绝未声明字段） */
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
 * 员工端顾客面（M3-C，方案 §四）：/api/staff/*，StaffJwtGuard + zod strict。
 * - GET  /customers?search=&page=&pageSize=   「我的顾客」列表（绑定 ∪ 企微归属并集，打码）
 * - GET  /customers/:id                       全貌详情（资料/订单/券/测肤/记忆/任务/码记录）
 * - GET  /customers/:id/phone                 拨号取号（真实号码，唯一明文出口 + 审计行）
 * - POST /customers/:id/memories              手写记忆直落（TABOO 类带 cautionHint 二次确认）
 * - POST /memories/:id/confirm                AI 待确认记忆 → 生效（限定本会话本人名下）
 * - DELETE /memories/:id                      删除本人手写/AI 待确认记忆（软墓碑）
 */
@Controller('staff')
@UseGuards(StaffJwtGuard)
export class StaffCustomersController {
  constructor(private readonly customers: StaffCustomersService) {}

  @Get('customers')
  list(@Staff() staff: StaffIdentity, @Query() query: unknown) {
    return this.customers.list(staff, parseOrBadRequest(StaffCustomerListQuerySchema, query));
  }

  /** 企微聊天工具栏入口：external_userid → 小程序顾客 userId（detail 页 id） */
  @Get('customers/by-external/:externalUserId')
  byExternalContact(
    @Staff() staff: StaffIdentity,
    @Param('externalUserId') externalUserId: string,
  ) {
    return this.customers.resolveByExternalUserId(staff, externalUserId);
  }

  @Get('customers/:id')
  detail(@Staff() staff: StaffIdentity, @Param('id') id: string) {
    return this.customers.detail(staff, id);
  }

  @Get('customers/:id/phone')
  phone(@Staff() staff: StaffIdentity, @Param('id') id: string) {
    return this.customers.dialPhone(staff, id);
  }

  @Post('customers/:id/memories')
  createMemory(@Staff() staff: StaffIdentity, @Param('id') id: string, @Body() body: unknown) {
    const input = parseOrBadRequest(StaffCustomerMemoryCreateSchema, body);
    return this.customers.createMemory(staff, id, input);
  }

  @Post('memories/:id/confirm')
  confirmMemory(@Staff() staff: StaffIdentity, @Param('id') id: string) {
    return this.customers.confirmMemory(staff, id);
  }

  @Delete('memories/:id')
  deleteMemory(@Staff() staff: StaffIdentity, @Param('id') id: string) {
    return this.customers.deleteMemory(staff, id);
  }
}
