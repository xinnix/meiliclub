import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { StaffInfoListQuerySchema } from '@meiliclub/shared';
import { StaffJwtGuard } from '../guards/staff-jwt.guard';
import { Staff } from '../staff.tokens';
import type { StaffIdentity } from '../staff.tokens';
import { StaffInfoService } from '../services/staff-info.service';

/** zod 校验失败 → 400（同 staff-tasks/staff-orders 范式；入参拒绝未声明字段） */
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
 * 员工端资讯面（方案 §五 5.2 / M5-N1）：/api/staff/info*，StaffJwtGuard + zod strict。
 * - GET  /info?category=&page=&pageSize=  资讯列表（员工可见 + 已读标 + AI 一句话）
 * - GET  /info/unread-count               未读数（角标 + 简报卡）
 * - POST /info/read-all                   全部已读
 * - GET  /info/:id                        详情全文 + 已读标（进详情由前端再调 read）
 * - POST /info/:id/read                   标已读（幂等）
 * 静态段（unread-count/read-all）必须声明在 :id 之前，避免被 :id 吞掉。
 * 评论/点赞端点是 M5-N2，本批不做。
 */
@Controller('staff')
@UseGuards(StaffJwtGuard)
export class StaffInfoController {
  constructor(private readonly info: StaffInfoService) {}

  @Get('info')
  list(@Staff() staff: StaffIdentity, @Query() query: unknown) {
    return this.info.list(staff.accountId, parseOrBadRequest(StaffInfoListQuerySchema, query));
  }

  @Get('info/unread-count')
  unreadCount(@Staff() staff: StaffIdentity) {
    return this.info.unreadCount(staff.accountId);
  }

  @Post('info/read-all')
  readAll(@Staff() staff: StaffIdentity) {
    return this.info.markAllRead(staff.accountId);
  }

  @Get('info/:id')
  detail(@Staff() staff: StaffIdentity, @Param('id') id: string) {
    return this.info.getDetail(staff.accountId, id);
  }

  @Post('info/:id/read')
  read(@Staff() staff: StaffIdentity, @Param('id') id: string) {
    return this.info.markRead(staff.accountId, id);
  }
}
