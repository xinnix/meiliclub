import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { STAFF_CUSTOMER_RULE_EVENT_TYPES, STAFF_TASK_ASSIGN_TOS } from '@meiliclub/shared';
import { router, permissionProcedure } from '../../../trpc/trpc';
import { NotFoundBusinessException } from '../../../core/exceptions';
import type { PrismaService } from '../../../prisma/prisma.service';

/**
 * 员工任务规则登记表（M4-A 拍板④「开关+参数级」管理端路由）。
 *
 * 范围收窄（spec 红线）：
 * - 只做既有规则行的启停与参数编辑（enabled/delayMinutes/titleTemplate/assignTo），
 *   不做增删规则行、不做规则逻辑编辑器——事件白名单与处理逻辑恒在代码
 *   （shared STAFF_TASK_RULE_DEFS），本表只是登记表；
 * - 可见与可改范围收窄到顾客回访类规则（STAFF_CUSTOMER_RULE_EVENT_TYPES 六事件键），
 *   货规则族（流转单/退货/库存/到店券）本批不接入配置页（阈值在 mono 侧另有配置），
 *   getMany 过滤 + update 二次校验双保险；
 * - 生效路径即时：规则引擎（StaffTaskRulesService.process）每次事件处理现查登记行
 *   （row 值优先，缺行回落 DEF），无缓存——保存后下一条事件即按新值执行。
 */

/** update 只放行四个可配字段；strict 拒绝 action/taskType/closeTaskTypes 等逻辑字段 */
export const UpdateStaffTaskRuleSchema = z
  .object({
    enabled: z.boolean(),
    delayMinutes: z.number().int().min(0).max(129_600), // 上限 90 天
    titleTemplate: z.string().trim().min(1, '标题模板不能为空').max(500),
    assignTo: z.enum(STAFF_TASK_ASSIGN_TOS),
  })
  .strict()
  .partial();

export type UpdateStaffTaskRuleInput = z.infer<typeof UpdateStaffTaskRuleSchema>;

const CONFIG_PAGE_GET_MANY_SCHEMA = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    where: z.any().optional(),
    orderBy: z.any().optional(),
  })
  .optional();

/** 可配范围守卫：规则行必须在顾客回访类事件白名单内（货规则行不可见亦不可改） */
export function assertRuleConfigurable(row: { eventType: string } | null, id: string): void {
  if (!row) throw new NotFoundBusinessException('StaffTaskRule', id);
  if (!(STAFF_CUSTOMER_RULE_EVENT_TYPES as readonly string[]).includes(row.eventType)) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: '该规则不在后台可配置范围（货规则族暂不开放，阈值在供应链侧配置）',
    });
  }
}

/** update 核心（纯函数便于单测）：取行 → 可配范围守卫 → 只写四个可配字段 */
export async function updateStaffTaskRule(
  prisma: PrismaService,
  id: string,
  data: UpdateStaffTaskRuleInput,
) {
  const row = await prisma.staffTaskRule.findUnique({ where: { id } });
  assertRuleConfigurable(row, id);
  return prisma.staffTaskRule.update({ where: { id }, data });
}

/** 配置页查询条件：事件白名单硬边界 + 调用方条件只作 AND 收窄（不能越界看到货规则行） */
export function customerRulePageWhere(extra: unknown): Record<string, unknown> {
  return {
    eventType: { in: STAFF_CUSTOMER_RULE_EVENT_TYPES as readonly string[] },
    AND: [extra && typeof extra === 'object' ? extra : {}],
  };
}

export const staffTaskRuleRouter = router({
  getMany: permissionProcedure('stafftaskrule', 'read')
    .input(CONFIG_PAGE_GET_MANY_SCHEMA)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 20;
      const skip = (page - 1) * pageSize;

      const where = customerRulePageWhere(input?.where);

      const [items, total] = await Promise.all([
        ctx.prisma.staffTaskRule.findMany({
          where,
          skip,
          take: pageSize,
          orderBy: input?.orderBy || [{ eventType: 'asc' }, { taskType: 'asc' }],
        }),
        ctx.prisma.staffTaskRule.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  update: permissionProcedure('stafftaskrule', 'update')
    .input(
      z.object({
        id: z.string().min(1),
        data: UpdateStaffTaskRuleSchema,
        include: z.any().optional(),
        select: z.any().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // 入参已由 UpdateStaffTaskRuleSchema（strict + partial）解析收敛，只写四个可配字段
      return updateStaffTaskRule(ctx.prisma, input.id, input.data);
    }),
});
