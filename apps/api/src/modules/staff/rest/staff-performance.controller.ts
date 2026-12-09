import { BadRequestException, Body, Controller, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { StaffPerformanceDraftInputSchema } from '@meiliclub/shared';
import { StaffJwtGuard } from '../guards/staff-jwt.guard';
import { Staff } from '../staff.tokens';
import type { StaffIdentity } from '../staff.tokens';
import { StaffPerformanceDraftService } from '../services/staff-performance-draft.service';

/** zod 校验失败 → 400（同 staff-points 范式；入参拒绝未声明字段） */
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
 * 员工端口述业绩草稿端点（M4-C）：POST /api/staff/performance/draft，StaffJwtGuard 商城会话。
 *
 * 暴露形态拍板（PR 说明用）：业绩登记页麦克风需要一个**同步、非流式、结构化回填**的
 * 调用——走 chat 工具流要经 SSE 会话再从回复里抠 JSON，表单场景既绕又脆；
 * 故页面走本 REST 端点（与开颜 notes extract 同形），同一份草稿能力仍以
 * draft_performance 工具注册进 STAFF_TOOL_REGISTRY 供对话场景调用。
 *
 * 底线：只出草稿不落库（提交走 mono 原接口）；手机号不进模型；范围按会话解析，
 * 入参无身份键；AI 不可用返回 degraded 草稿（HTTP 200），页面照常手动填写。
 */
@Controller('staff')
@UseGuards(StaffJwtGuard)
export class StaffPerformanceController {
  constructor(private readonly drafts: StaffPerformanceDraftService) {}

  @Post('performance/draft')
  draft(@Staff() staff: StaffIdentity, @Body() body: unknown) {
    return this.drafts.draft(staff, parseOrBadRequest(StaffPerformanceDraftInputSchema, body));
  }
}
