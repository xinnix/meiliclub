import { z } from 'zod';
import { router, permissionProcedure, getCopilotTaskService } from '../../../trpc/trpc';
import { CreateCopilotTaskSchema } from '@meiliclub/shared';

const listQuerySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    search: z.string().optional(),
    where: z.any().optional(),
    orderBy: z.any().optional(),
  })
  .optional();

/**
 * 销售任务管理（通用任务引擎的 admin 面）
 * 任务来源：系统事件钩子（ORDER）自动排期 + admin 手建（ADMIN_MANUAL）；
 * 派单一律从 Contact 归属销售解析。提供手建、查询与代处理
 * （标记完成/忽略，handledBy 以 admin: 前缀与销售动作区分）。
 */
export const copilotTaskRouter = router({
  create: permissionProcedure('copilottask', 'write')
    .input(z.object({ data: CreateCopilotTaskSchema }))
    .mutation(async ({ input }) => {
      return getCopilotTaskService().createTask({
        contactId: input.data.contactId,
        taskType: input.data.taskType,
        sourceType: 'ADMIN_MANUAL',
        sourceId: null,
        title: input.data.title,
        triggerAt: input.data.triggerAt,
        payload: { note: input.data.note ?? null },
      });
    }),

  getMany: permissionProcedure('copilottask', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;

      const where: any = input?.where && typeof input.where === 'object' ? { ...input.where } : {};
      // StandardListPage 的搜索字段经 dataProvider 落在 where.search（contains），剥离后转客户条件
      const search =
        input?.search ?? (typeof where.search === 'string' ? where.search : where.search?.contains);
      delete where.search;
      if (search) {
        where.contact = {
          OR: [
            { nickname: { contains: search, mode: 'insensitive' } },
            { phone: { contains: search } },
          ],
        };
      }

      const [items, total] = await Promise.all([
        ctx.prisma.copilotTask.findMany({
          where,
          include: {
            contact: { select: { id: true, nickname: true, phone: true } },
            assignee: { select: { id: true, name: true, wecomUserid: true } },
          },
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || [{ triggerAt: 'desc' }],
        }),
        ctx.prisma.copilotTask.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  getOne: permissionProcedure('copilottask', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      return ctx.prisma.copilotTask.findUnique({
        where: { id: input.id },
        include: {
          contact: { select: { id: true, nickname: true, phone: true } },
          assignee: { select: { id: true, name: true, wecomUserid: true } },
        },
      });
    }),

  /** 代处理：仅 PENDING 可流转（条件更新保证并发安全），handledBy 记 admin: 前缀 */
  setStatus: permissionProcedure('copilottask', 'write')
    .input(
      z.object({
        id: z.string(),
        action: z.enum(['sent', 'dismissed']),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const status = input.action === 'sent' ? 'DONE' : 'DISMISSED';
      const { count } = await ctx.prisma.copilotTask.updateMany({
        where: { id: input.id, status: 'PENDING' },
        data: { status, handledBy: `admin:${ctx.user?.id ?? ''}`, doneAt: new Date() },
      });
      if (count === 0) {
        throw new Error('任务不存在或已处理');
      }
      return { status };
    }),
});
