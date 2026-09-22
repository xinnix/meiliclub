import { z } from 'zod';
import { CreateEmployeeSchema, UpdateEmployeeSchema } from '@opencode/shared';
import { router, permissionProcedure } from '../../../trpc/trpc';
import { getEmployeeService } from '../../../trpc/trpc';
import { NotFoundBusinessException, ErrorCodes } from '../../../core/exceptions';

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

export const employeeRouter = router({
  getMany: permissionProcedure('employee', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;

      const where: any = input?.where && typeof input.where === 'object' ? { ...input.where } : {};
      if (input?.search) {
        where.OR = [
          { name: { contains: input.search, mode: 'insensitive' } },
          { title: { contains: input.search, mode: 'insensitive' } },
        ];
      }

      const [items, total] = await Promise.all([
        ctx.prisma.employee.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || [{ sort: 'asc' }, { createdAt: 'desc' }],
        }),
        ctx.prisma.employee.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  getOne: permissionProcedure('employee', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const employee = await ctx.prisma.employee.findUnique({ where: { id: input.id } });
      if (!employee)
        throw new NotFoundBusinessException('Employee', input.id, ErrorCodes.NOT_FOUND);
      return employee;
    }),

  create: permissionProcedure('employee', 'create')
    .input(z.object({ data: CreateEmployeeSchema }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.employee.create({
        data: {
          ...input.data,
          createdById: ctx.user?.id,
          updatedById: ctx.user?.id,
        },
      });
    }),

  update: permissionProcedure('employee', 'update')
    .input(z.object({ id: z.string(), data: UpdateEmployeeSchema }))
    .mutation(async ({ ctx, input }) => {
      // 企微 userid 变更 → 清空活码缓存，下次小程序查询时按新 userid 重新生成
      const invalidate =
        input.data.wecomUserid !== undefined ? { qrUrl: null, contactWayConfigId: null } : {};
      return ctx.prisma.employee.update({
        where: { id: input.id },
        data: { ...input.data, ...invalidate, updatedById: ctx.user?.id },
      });
    }),

  delete: permissionProcedure('employee', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.employee.delete({ where: { id: input.id } });
    }),

  deleteMany: permissionProcedure('employee', 'delete')
    .input(z.object({ ids: z.array(z.string()) }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.employee.deleteMany({ where: { id: { in: input.ids } } });
    }),

  /** 从企微通讯录按部门一键同步成员（销售部门 ID 在平台参数配置） */
  syncFromWecom: permissionProcedure('employee', 'create')
    .input(z.object({}).optional())
    .mutation(async ({ ctx }) => {
      return getEmployeeService().syncFromWecom(ctx.user?.id);
    }),
});
