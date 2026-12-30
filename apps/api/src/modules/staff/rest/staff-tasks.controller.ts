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
  StaffCompleteTaskSchema,
  StaffCreateTaskSchema,
  StaffRescheduleTaskSchema,
  StaffScriptTaskSchema,
  StaffTaskListQuerySchema,
  StaffUrgeTaskSchema,
} from '@meiliclub/shared';
import { StaffJwtGuard } from '../guards/staff-jwt.guard';
import { Staff } from '../staff.tokens';
import type { StaffIdentity } from '../staff.tokens';
import { StaffTasksService } from '../services/staff-tasks.service';
import { StaffTodayService } from '../services/staff-today.service';

/** zod 校验失败 → 400（同 channel/mall 范式；入参拒绝未声明字段） */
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
 * 员工端统一 REST 面（拆分方案 §4.2 / D1 item 4）：/api/staff/*，全部 StaffJwtGuard + zod。
 * - GET  /today                          早报 + 今日待办 + 速览（当日缓存）
 * - GET  /tasks?status=                  任务列表（范围过滤）
 * - GET  /tasks/:id                      任务详情
 * - POST /tasks/:id/complete             登记结果
 * - POST /tasks/:id/reschedule           改期
 * - POST /tasks/:id/script               生成/取缓存话术
 * - POST /tasks                          手建任务（店长/经销商）
 * - POST /tasks/:id/urge                 催办（店长/经销商）
 * - GET  /stats                          按员工/门店/辖区汇总
 */
@Controller('staff')
@UseGuards(StaffJwtGuard)
export class StaffTasksController {
  constructor(
    private readonly tasks: StaffTasksService,
    private readonly today: StaffTodayService,
  ) {}

  @Get('today')
  getToday(@Staff() staff: StaffIdentity) {
    return this.today.getToday(staff);
  }

  @Get('tasks')
  list(@Staff() staff: StaffIdentity, @Query() query: unknown) {
    return this.tasks.list(staff, parseOrBadRequest(StaffTaskListQuerySchema, query));
  }

  @Get('tasks/:id')
  get(@Staff() staff: StaffIdentity, @Param('id') id: string) {
    return this.tasks.get(staff, id);
  }

  @Post('tasks')
  create(@Staff() staff: StaffIdentity, @Body() body: unknown) {
    return this.tasks.create(staff, parseOrBadRequest(StaffCreateTaskSchema, body));
  }

  @Post('tasks/:id/complete')
  complete(@Staff() staff: StaffIdentity, @Param('id') id: string, @Body() body: unknown) {
    return this.tasks.complete(staff, id, parseOrBadRequest(StaffCompleteTaskSchema, body));
  }

  @Post('tasks/:id/reschedule')
  reschedule(@Staff() staff: StaffIdentity, @Param('id') id: string, @Body() body: unknown) {
    return this.tasks.reschedule(staff, id, parseOrBadRequest(StaffRescheduleTaskSchema, body));
  }

  @Post('tasks/:id/script')
  script(@Staff() staff: StaffIdentity, @Param('id') id: string, @Body() body: unknown) {
    return this.tasks.script(staff, id, parseOrBadRequest(StaffScriptTaskSchema, body));
  }

  @Post('tasks/:id/urge')
  urge(@Staff() staff: StaffIdentity, @Param('id') id: string, @Body() body: unknown) {
    const { note } = parseOrBadRequest(StaffUrgeTaskSchema, body);
    return this.tasks.urge(staff, id, note);
  }

  @Get('stats')
  stats(@Staff() staff: StaffIdentity) {
    return this.tasks.stats(staff);
  }
}
