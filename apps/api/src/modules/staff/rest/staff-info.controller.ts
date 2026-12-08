import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { CreateArticleCommentSchema, StaffInfoListQuerySchema } from '@meiliclub/shared';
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
 * - GET  /info/:id                        详情全文 + 已读标 + aiSummary（无缓存 null）+ 评论（M5-N2）
 * - POST /info/:id/read                   标已读（幂等）
 * - POST /info/:id/summary                AI 总结懒生成/读缓存（M5-N2，失败 503 不写缓存）
 * - POST /info/:id/comments               员工留言（过违禁词，命中 422；M5-N2）
 * - POST /comments/:id/like               「有帮助」点赞开关（幂等；M5-N2）
 * 静态段（unread-count/read-all）必须声明在 :id 之前，避免被 :id 吞掉。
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
    return this.info.getDetail(staff, id);
  }

  @Post('info/:id/read')
  read(@Staff() staff: StaffIdentity, @Param('id') id: string) {
    return this.info.markRead(staff.accountId, id);
  }

  @Post('info/:id/summary')
  summary(@Staff() staff: StaffIdentity, @Param('id') id: string) {
    return this.info.getOrCreateSummary(staff, id);
  }

  @Post('info/:id/comments')
  addComment(@Staff() staff: StaffIdentity, @Param('id') id: string, @Body() body: unknown) {
    const { content } = parseOrBadRequest(CreateArticleCommentSchema, body);
    return this.info.addComment(staff, id, content);
  }

  @Post('comments/:id/like')
  toggleLike(@Staff() staff: StaffIdentity, @Param('id') id: string) {
    return this.info.toggleCommentLike(staff, id);
  }
}
