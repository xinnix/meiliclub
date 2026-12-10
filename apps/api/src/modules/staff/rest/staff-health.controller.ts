import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { StaffJwtGuard } from '../guards/staff-jwt.guard';
import { Staff } from '../staff.tokens';
import type { StaffIdentity } from '../staff.tokens';
import { StaffStoreHealthService } from '../services/staff-store-health.service';

/** zod 校验失败 → 400（staff-orders 同范式） */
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

/** GET /api/staff/health 入参：date 缺省昨日（UTC+8）；days 缺省 1、上限 90 */
const StaffHealthQuerySchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'date 须为 YYYY-MM-DD')
    .optional(),
  days: z.coerce.number().int().min(1).max(90).optional(),
});

/**
 * 门店健康度查询（staffapp H4 数据源，方案 2026-12-10 §四）：
 * GET /api/staff/health?date=YYYY-MM-DD&days=N → StaffHealthResponseSchema
 * （scope/dataDate/items）。范围过滤在服务端 resolveScope（staff-store-visit 先例）：
 * HQ=全部 / DEALER=辖区 / STORE·SELF=本店；越权（未关联门店档案）403。
 */
@Controller('staff/health')
@UseGuards(StaffJwtGuard)
export class StaffHealthController {
  constructor(private readonly storeHealth: StaffStoreHealthService) {}

  @Get()
  health(@Staff() staff: StaffIdentity, @Query() query: unknown) {
    const parsed = parseOrBadRequest(StaffHealthQuerySchema, query);
    return this.storeHealth.listForStaff(staff, parsed);
  }
}
