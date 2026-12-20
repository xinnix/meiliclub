import { BadRequestException, Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { StaffJwtGuard } from '../guards/staff-jwt.guard';
import { Staff } from '../staff.tokens';
import type { StaffIdentity } from '../staff.tokens';
import { StaffGuideOverviewService } from '../services/staff-guide-overview.service';

/** zod 校验失败 → 400（staff-health 同范式） */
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

/** GET /api/staff/guide-overview 入参：days 缺省 30（1..90）；dealerId 仅 HQ 下钻用 */
const StaffGuideOverviewQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(30),
  dealerId: z.coerce.number().int().positive().optional(),
});

const GuideExtIdSchema = z.coerce.number().int().positive();

/**
 * 员工端经销商美导看板（item 103）：
 * - GET /api/staff/guide-overview → StaffGuideOverviewResponse
 * - GET /api/staff/guide-overview/guides/:guideExtId → StaffGuideDetailResponse
 * 仅 DEALER / HQ 可访问（服务层 scope 校验）。
 */
@Controller('staff/guide-overview')
@UseGuards(StaffJwtGuard)
export class StaffGuideOverviewController {
  constructor(private readonly guideOverview: StaffGuideOverviewService) {}

  @Get()
  overview(@Staff() staff: StaffIdentity, @Query() query: unknown) {
    const parsed = parseOrBadRequest(StaffGuideOverviewQuerySchema, query);
    return this.guideOverview.overview(staff, parsed);
  }

  @Get('guides/:guideExtId')
  detail(
    @Staff() staff: StaffIdentity,
    @Param('guideExtId') guideExtId: string,
    @Query() query: unknown,
  ) {
    const id = parseOrBadRequest(GuideExtIdSchema, guideExtId);
    const parsed = parseOrBadRequest(StaffGuideOverviewQuerySchema, query);
    return this.guideOverview.detail(staff, id, parsed);
  }
}
