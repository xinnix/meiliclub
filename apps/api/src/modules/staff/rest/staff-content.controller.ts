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
import {
  StaffContentListQuerySchema,
  StaffContentPublishInputSchema,
  StaffContentRemixInputSchema,
} from '@meiliclub/shared';
import { StaffJwtGuard } from '../guards/staff-jwt.guard';
import { Staff } from '../staff.tokens';
import type { StaffIdentity } from '../staff.tokens';
import { StaffContentService } from '../services/staff-content.service';

/** zod 校验失败 → 400（同 staff-info 范式；入参拒绝未声明字段） */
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
 * 员工端营销内容面（方案 §四 4.2 / M5-M1）：/api/staff/content*，StaffJwtGuard + zod strict。
 * - GET  /content?filter=all|pending|published&page=&pageSize=  列表（范围匹配 + 我的回执 + 统计三指标）
 * - GET  /content/:id                 详情（首次访问建回执 ALLOCATED）
 * - POST /content/:id/publish         发布回填（→ 自动生成已完成内容任务进看板，幂等）
 * - POST /content/:id/remix           一键成稿（M5-M2：staff_content_remix 场景 + 违禁词 + 缓存幂等）
 */
@Controller('staff')
@UseGuards(StaffJwtGuard)
export class StaffContentController {
  constructor(private readonly content: StaffContentService) {}

  @Get('content')
  list(@Staff() staff: StaffIdentity, @Query() query: unknown) {
    return this.content.list(staff, parseOrBadRequest(StaffContentListQuerySchema, query));
  }

  @Get('content/:id')
  detail(@Staff() staff: StaffIdentity, @Param('id') id: string) {
    return this.content.getDetail(staff, id);
  }

  @Post('content/:id/publish')
  publish(@Staff() staff: StaffIdentity, @Param('id') id: string, @Body() body: unknown) {
    return this.content.publish(staff, id, parseOrBadRequest(StaffContentPublishInputSchema, body));
  }

  /** 一键成稿（M5-M2）：{platform: fx|xhs|dy, refresh?}，响应契约见 shared StaffContentRemixResult */
  @Post('content/:id/remix')
  remix(@Staff() staff: StaffIdentity, @Param('id') id: string, @Body() body: unknown) {
    return this.content.remix(staff, id, parseOrBadRequest(StaffContentRemixInputSchema, body));
  }
}
