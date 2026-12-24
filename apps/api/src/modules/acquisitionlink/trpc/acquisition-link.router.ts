import { z } from 'zod';
import { CreateAcquisitionLinkSchema, UpdateAcquisitionLinkSchema } from '@meiliclub/shared';
import { router, permissionProcedure, getAcquisitionLinkService } from '../../../trpc/trpc';

const listQuerySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    search: z.string().optional(),
    status: z.enum(['ACTIVE', 'DELETED']).optional(),
    where: z.any().optional(),
    orderBy: z.any().optional(),
  })
  .optional();

const updateInputSchema = z.object({
  ...UpdateAcquisitionLinkSchema.shape,
  id: z.string().min(1),
  data: UpdateAcquisitionLinkSchema.optional(),
});

/**
 * 获客助手获客链接管理（权限域 acquisitionlink，总部运营使用）。
 * getMany 供 StandardListPage / dataProvider 消费；list 为同契约别名。
 */
export const acquisitionLinkRouter = router({
  getMany: permissionProcedure('acquisitionlink', 'read')
    .input(listQuerySchema)
    .query(async ({ input }) => {
      return getAcquisitionLinkService().listLinks({
        page: input?.page,
        pageSize: input?.limit ?? input?.pageSize,
        search: input?.search,
        status: input?.status,
        where: input?.where,
        orderBy: input?.orderBy,
      });
    }),

  list: permissionProcedure('acquisitionlink', 'read')
    .input(listQuerySchema)
    .query(async ({ input }) => {
      return getAcquisitionLinkService().listLinks({
        page: input?.page,
        pageSize: input?.limit ?? input?.pageSize,
        search: input?.search,
        status: input?.status,
        where: input?.where,
        orderBy: input?.orderBy,
      });
    }),

  getOne: permissionProcedure('acquisitionlink', 'read')
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ input }) => {
      return getAcquisitionLinkService().getOne(input.id);
    }),

  /** 新建/编辑表单候选：在职且有企微 userid 的员工 + 企微部门（含按 Employee 估算的人数） */
  formOptions: permissionProcedure('acquisitionlink', 'read')
    .input(z.object({}).optional())
    .query(async ({ ctx }) => {
      const [employees, departments, deptCounts] = await Promise.all([
        ctx.prisma.employee.findMany({
          where: { isActive: true, wecomUserid: { not: '' } },
          select: { id: true, name: true, wecomUserid: true, wecomDeptId: true },
          orderBy: [{ sort: 'asc' }, { name: 'asc' }],
        }),
        ctx.prisma.wecomDepartment.findMany({
          select: { deptId: true, name: true, parentId: true, order: true },
          orderBy: [{ order: 'asc' }, { deptId: 'asc' }],
        }),
        ctx.prisma.employee.groupBy({
          by: ['wecomDeptId'],
          where: { isActive: true, wecomDeptId: { not: null } },
          _count: { _all: true },
        }),
      ]);
      const countByDept = new Map<number, number>(
        deptCounts
          .filter((d) => d.wecomDeptId != null)
          .map((d) => [d.wecomDeptId as number, d._count._all] as const),
      );
      return {
        employees: employees.filter((e) => Boolean(e.wecomUserid)),
        departments: departments.map((d) => ({
          ...d,
          employeeCount: countByDept.get(d.deptId) ?? 0,
        })),
      };
    }),

  create: permissionProcedure('acquisitionlink', 'create')
    .input(CreateAcquisitionLinkSchema)
    .mutation(async ({ ctx, input }) => {
      return getAcquisitionLinkService().createLink(input, ctx.user?.id);
    }),

  update: permissionProcedure('acquisitionlink', 'update')
    .input(updateInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { id, data, ...flat } = input;
      const payload = {
        ...(data ?? {}),
        ...Object.fromEntries(Object.entries(flat).filter(([, v]) => v !== undefined)),
      };
      return getAcquisitionLinkService().updateLink(id, payload, ctx.user?.id);
    }),

  delete: permissionProcedure('acquisitionlink', 'delete')
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      return getAcquisitionLinkService().removeLink(input.id, ctx.user?.id);
    }),

  customers: permissionProcedure('acquisitionlink', 'read')
    .input(
      z.object({
        id: z.string().min(1),
        cursor: z.string().optional(),
        limit: z.number().int().positive().max(1000).optional(),
      }),
    )
    .query(async ({ input }) => {
      return getAcquisitionLinkService().customers(input);
    }),

  statistic: permissionProcedure('acquisitionlink', 'read')
    .input(
      z.object({
        id: z.string().min(1),
        startDate: z.string().min(1),
        endDate: z.string().min(1),
      }),
    )
    .query(async ({ input }) => {
      return getAcquisitionLinkService().statistic(input);
    }),

  quota: permissionProcedure('acquisitionlink', 'read')
    .input(z.object({}).optional())
    .query(async () => {
      return getAcquisitionLinkService().quota();
    }),

  syncList: permissionProcedure('acquisitionlink', 'update')
    .input(z.object({}).optional())
    .mutation(async () => {
      return getAcquisitionLinkService().syncList();
    }),
});
