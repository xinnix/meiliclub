import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { Prisma } from '@meiliclub/database';
import {
  STAFF_TASK_ASSIGN_TOS,
  STAFF_TASK_RULE_DEFS,
  STAFF_TASK_RULE_EVENT_TYPES,
  STAFF_TASK_TYPES,
  type StaffTaskRuleDef,
} from '@meiliclub/shared';
import { router, permissionProcedure } from '../../../trpc/trpc';
import { NotFoundBusinessException } from '../../../core/exceptions';
import type { PrismaService } from '../../../prisma/prisma.service';

/**
 * 员工任务规则登记表（管理端路由，登记表可编辑化）：
 *
 * - 只做登记表行（staff_task_rules）的增删改查：启停 / 延迟 / 标题模板 / 派给谁 /
 *   事件（eventType）与任务类型（taskType）组合切换 / 名称；
 * - 规则引擎的事件白名单与处理逻辑恒在代码（shared STAFF_TASK_RULE_DEFS），
 *   登记表只能覆盖「已注册的 (eventType, taskType) 规则组合」的参数，不提供逻辑编辑器；
 * - 事件白名单 = STAFF_TASK_RULE_EVENT_TYPES（全部走规则表的事件），
 *   getMany 查询边界 + 写操作二次校验双保险，越界行不可见也不可改；
 * - 删除语义：登记行删除后规则引擎回落代码默认配置（DEF），不会停用规则；
 *   要停用请用 enabled 开关。界面文案与接口返回值（restoredToDefault）均写明；
 * - 生效路径即时：规则引擎每次事件现查登记行（无缓存），保存后下一条事件即生效。
 */

const DelayMinutesSchema = z.number().int().min(0).max(129_600); // 上限 90 天

/** 已注册规则组合（eventType + taskType；CLOSE 规则 taskType 为 null） */
export function findRuleDef(
  eventType: string,
  taskType: string | null | undefined,
): StaffTaskRuleDef | undefined {
  const normalizedTaskType = taskType ?? null;
  return STAFF_TASK_RULE_DEFS.find(
    (d) => d.eventType === eventType && (d.taskType ?? null) === normalizedTaskType,
  );
}

/** 只放行登记表可配字段；strict 拒绝 action/closeTaskTypes/subjectType 等引擎逻辑字段 */
export const UpdateStaffTaskRuleSchema = z
  .object({
    name: z.string().trim().min(1, '规则名不能为空').max(100),
    enabled: z.boolean(),
    delayMinutes: DelayMinutesSchema,
    titleTemplate: z.string().trim().min(1, '标题模板不能为空').max(500),
    assignTo: z.enum(STAFF_TASK_ASSIGN_TOS),
    eventType: z.enum(STAFF_TASK_RULE_EVENT_TYPES),
    taskType: z.enum(STAFF_TASK_TYPES).nullable(),
  })
  .strict()
  .partial();

export type UpdateStaffTaskRuleInput = z.infer<typeof UpdateStaffTaskRuleSchema>;

export const CreateStaffTaskRuleSchema = z
  .object({
    eventType: z.enum(STAFF_TASK_RULE_EVENT_TYPES),
    taskType: z.enum(STAFF_TASK_TYPES).nullable().optional(),
    name: z.string().trim().min(1, '规则名不能为空').max(100).optional(),
    enabled: z.boolean().default(true),
    delayMinutes: DelayMinutesSchema,
    titleTemplate: z.string().trim().min(1, '标题模板不能为空').max(500),
    assignTo: z.enum(STAFF_TASK_ASSIGN_TOS),
  })
  .strict();

export type CreateStaffTaskRuleInput = z.infer<typeof CreateStaffTaskRuleSchema>;

const CONFIG_PAGE_GET_MANY_SCHEMA = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    where: z.any().optional(),
    orderBy: z.any().optional(),
  })
  .optional();

/** 可配范围守卫：规则行事件必须在规则表事件白名单内（越界行不可见亦不可改） */
export function assertRuleConfigurable<T extends { eventType: string }>(
  row: T | null,
  id: string,
): T {
  if (!row) throw new NotFoundBusinessException('StaffTaskRule', id);
  if (!(STAFF_TASK_RULE_EVENT_TYPES as readonly string[]).includes(row.eventType)) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: '该规则事件不在员工任务规则白名单内，不可配置',
    });
  }
  return row;
}

/** 逻辑字段恒从代码 DEF 回填：登记表不承载规则引擎逻辑（action/closeTaskTypes/priority 等） */
function ruleLogicFields(def: StaffTaskRuleDef): Prisma.StaffTaskRuleUncheckedUpdateInput {
  return {
    eventType: def.eventType,
    taskType: def.taskType ?? null,
    action: def.action,
    subjectType: def.subjectType,
    closeTaskTypes: (def.closeTaskTypes ?? Prisma.JsonNull) as Prisma.InputJsonValue,
    closeMatchKey: def.closeMatchKey ?? null,
    actionKey: def.actionKey ?? null,
    priority: def.priority,
    description: def.description ?? null,
  };
}

/** 组合唯一冲突（业务中文文案；唯一性由 (event_type, task_type) 复合唯一 + partial 索引兜底） */
function pairConflict(): TRPCError {
  return new TRPCError({
    code: 'CONFLICT',
    message: '该事件与任务类型的规则组合已存在登记行，请直接编辑对应规则',
  });
}

/** update 核心（纯函数便于单测）：取行 → 白名单守卫 → 校验目标组合 → 写登记字段 */
export async function updateStaffTaskRule(
  prisma: PrismaService,
  id: string,
  data: UpdateStaffTaskRuleInput,
) {
  const row = assertRuleConfigurable(await prisma.staffTaskRule.findUnique({ where: { id } }), id);
  const { eventType, taskType, ...rest } = data;
  const targetEventType = eventType ?? row.eventType;
  const targetTaskType = taskType !== undefined ? taskType : row.taskType;
  const pairChanged =
    targetEventType !== row.eventType || (targetTaskType ?? null) !== (row.taskType ?? null);
  const updateData: Prisma.StaffTaskRuleUncheckedUpdateInput = { ...rest };
  if (pairChanged) {
    const def = findRuleDef(targetEventType, targetTaskType);
    if (!def) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message:
          '该事件与任务类型的组合未在系统规则清单中注册，无法保存（规则逻辑由代码白名单定义）',
      });
    }
    const duplicate = await prisma.staffTaskRule.findFirst({
      where: {
        eventType: targetEventType,
        taskType: targetTaskType ?? null,
        NOT: { id },
      },
      select: { id: true },
    });
    if (duplicate) throw pairConflict();
    Object.assign(updateData, ruleLogicFields(def), {
      ...(data.name === undefined ? { name: def.name } : {}),
    });
  }
  try {
    return await prisma.staffTaskRule.update({ where: { id }, data: updateData });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw pairConflict();
    }
    throw err;
  }
}

/** create 核心：仅允许已注册组合（eventType + taskType），逻辑字段从 DEF 回填 */
export async function createStaffTaskRule(prisma: PrismaService, data: CreateStaffTaskRuleInput) {
  const def = findRuleDef(data.eventType, data.taskType ?? null);
  if (!def) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: '该事件与任务类型的组合未在系统规则清单中注册，无法新增（规则逻辑由代码白名单定义）',
    });
  }
  const existing = await prisma.staffTaskRule.findFirst({
    where: { eventType: def.eventType, taskType: def.taskType ?? null },
    select: { id: true },
  });
  if (existing) throw pairConflict();
  const logic = ruleLogicFields(def);
  const createData = {
    ...logic,
    taskType: def.taskType ?? null,
    name: data.name ?? def.name,
    enabled: data.enabled ?? true,
    delayMinutes: data.delayMinutes,
    titleTemplate: data.titleTemplate,
    assignTo: data.assignTo,
  } as Prisma.StaffTaskRuleUncheckedCreateInput;
  try {
    return await prisma.staffTaskRule.create({ data: createData });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw pairConflict();
    }
    throw err;
  }
}

/** delete 核心：删除登记行后引擎回落代码默认（restoredToDefault 提示前端/调用方） */
export async function deleteStaffTaskRule(prisma: PrismaService, id: string) {
  const row = assertRuleConfigurable(await prisma.staffTaskRule.findUnique({ where: { id } }), id);
  await prisma.staffTaskRule.delete({ where: { id } });
  return {
    id,
    restoredToDefault: Boolean(findRuleDef(row.eventType, row.taskType)),
  };
}

/** 配置页查询条件：规则表事件白名单硬边界 + 调用方条件只作 AND 收窄（不能越界看到白名单外行） */
export function rulePageWhere(extra: unknown): Record<string, unknown> {
  return {
    eventType: { in: STAFF_TASK_RULE_EVENT_TYPES as readonly string[] },
    AND: [extra && typeof extra === 'object' ? extra : {}],
  };
}

export const staffTaskRuleRouter = router({
  getMany: permissionProcedure('stafftaskrule', 'read')
    .input(CONFIG_PAGE_GET_MANY_SCHEMA)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 50;
      const skip = (page - 1) * pageSize;

      const where = rulePageWhere(input?.where);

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

  create: permissionProcedure('stafftaskrule', 'update')
    .input(
      z.object({
        data: CreateStaffTaskRuleSchema,
        include: z.any().optional(),
        select: z.any().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => createStaffTaskRule(ctx.prisma, input.data)),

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
      // 入参已由 UpdateStaffTaskRuleSchema（strict + partial）解析收敛，只写可配字段
      return updateStaffTaskRule(ctx.prisma, input.id, input.data);
    }),

  delete: permissionProcedure('stafftaskrule', 'update')
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => deleteStaffTaskRule(ctx.prisma, input.id)),
});
