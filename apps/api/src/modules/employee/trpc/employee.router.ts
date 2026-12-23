import { z } from 'zod';
import {
  CreateEmployeeSchema,
  UpdateEmployeeSchema,
  ReassignAdvisorSchema,
  RevokeAdvisorSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure } from '../../../trpc/trpc';
import {
  getEmployeeService,
  getAdvisorAssignService,
  getChannelBindingService,
} from '../../../trpc/trpc';
import { NotFoundBusinessException, ErrorCodes } from '../../../core/exceptions';
import {
  listStaffAccounts,
  listStaffPointsAccounts,
  listStaffPointsLedgers,
  staffAccountsQuerySchema,
  staffPointsAccountsQuerySchema,
  staffPointsLedgersQuerySchema,
} from './staff-wallet.queries';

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
      // 企微 userid 变更 → 清空三个投递缓存（二维码/二维码 config_id/插件 config_id），
      // 下次小程序查询时按新 userid 重新生成（advisor-assignment-plan §9.3）
      const invalidate =
        input.data.wecomUserid !== undefined
          ? { qrUrl: null, contactWayConfigId: null, pluginConfigId: null }
          : {};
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

  /** 从企微通讯录按品牌总部部门一键同步成员（品牌总部部门 ID 在平台参数配置） */
  syncFromWecom: permissionProcedure('employee', 'create')
    .input(z.object({}).optional())
    .mutation(async ({ ctx }) => {
      return getEmployeeService().syncFromWecom(ctx.user?.id);
    }),

  /** 从企微通讯录同步员工手机号（美容师配对钥匙；失败/缺失在返回值报表里可见） */
  syncPhonesFromWecom: permissionProcedure('employee', 'update')
    .input(z.object({}).optional())
    .mutation(async () => {
      return getEmployeeService().syncPhonesFromWecom();
    }),

  // ─── 专属顾问分配（advisor-assignment-plan Phase A admin 侧）──────

  /** 员工列表附加指标：在跟客户数 / 30 天顾问渠道新增好友（批量一次查，避免 N+1） */
  assignStats: permissionProcedure('employee', 'read')
    .input(z.object({ employeeIds: z.array(z.string()).max(200) }))
    .query(async ({ input }) => {
      const stats = await getAdvisorAssignService().getEmployeeStats(input.employeeIds);
      return Object.fromEntries(stats);
    }),

  /** 专属顾问（已加企微）：配对 StoreStaff 下挂用户名单（员工页抽屉，与分配单并列） */
  advisorCustomers: permissionProcedure('employee', 'read')
    .input(
      z.object({
        employeeId: z.string().min(1).optional(),
        storeStaffId: z.string().min(1).optional(),
        page: z.number().int().positive().optional(),
        pageSize: z.number().int().positive().optional(),
        search: z.string().trim().max(100).optional(),
      }),
    )
    .query(({ input }) =>
      getChannelBindingService().advisorCustomers({
        storeStaffId: input.storeStaffId,
        employeeId: input.employeeId,
        page: input.page ?? 1,
        pageSize: input.pageSize ?? 10,
        search: input.search,
      }),
    ),

  /** 某顾问的分配记录（抽屉明细） */
  listAssignments: permissionProcedure('employee', 'read')
    .input(
      z.object({
        employeeId: z.string().optional(),
        page: z.number().int().positive().optional(),
        pageSize: z.number().int().positive().optional(),
      }),
    )
    .query(async ({ input }) => {
      return getAdvisorAssignService().listAssignments(input);
    }),

  /** 强制改派（旧记录 REVOKED/ADMIN，新记录 source=ADMIN） */
  reassign: permissionProcedure('employee', 'update')
    .input(ReassignAdvisorSchema)
    .mutation(async ({ input }) => {
      const result = await getAdvisorAssignService().reassign(input);
      return result.view;
    }),

  /** 收回分配（客户回到无主状态，下次访问重新分配） */
  revokeAssignment: permissionProcedure('employee', 'update')
    .input(RevokeAdvisorSchema)
    .mutation(async ({ input }) => {
      return getAdvisorAssignService().revokeAssignment(input.assignmentId);
    }),

  // ─── 员工端账号状态与美容师积分钱包（Phase 3 盲区 2，只读）──────

  /** 员工端账号状态列表（排障：企微绑定、数据范围、最近活跃；不返回手机号） */
  staffAccounts: permissionProcedure('employee', 'read')
    .input(staffAccountsQuerySchema)
    .query(({ ctx, input }) => listStaffAccounts(ctx.prisma, input)),

  /** 美容师积分钱包列表（含批量聚合的扣回/兑换统计） */
  staffPointsAccounts: permissionProcedure('employee', 'read')
    .input(staffPointsAccountsQuerySchema)
    .query(({ ctx, input }) => listStaffPointsAccounts(ctx.prisma, input)),

  /** 美容师积分流水明细（按账户分页） */
  staffPointsLedgers: permissionProcedure('employee', 'read')
    .input(staffPointsLedgersQuerySchema)
    .query(({ ctx, input }) => listStaffPointsLedgers(ctx.prisma, input)),
});
