import { z } from 'zod';
import {
  OrderStatusSchema,
  ChannelBindingSourceSchema,
  ChannelBindingStatusSchema,
  AdminRebindChannelBindingSchema,
  AssignStoreStaffPairingSchema,
  UpdateEmployeePhoneSchema,
  BeauticianHandoverInputSchema,
  ExecuteBeauticianHandoverSchema,
} from '@meiliclub/shared';
import {
  router,
  permissionProcedure,
  getChannelPairingService,
  getChannelBindingService,
  getWecomDeptMappingService,
  getEmployeeService,
  getChannelGuideStoresService,
  getBeauticianHandoverService,
  getMasterDataGuardService,
} from '../../../trpc/trpc';
import { NotFoundBusinessException, ErrorCodes } from '../../../core/exceptions';

/**
 * 渠道门店线管理端接口（A-P3 / C4）：
 * - pairingReport / pairingList / autoPair / assignPairing / syncEmployeePhones /
 *   updateEmployeePhone：美容师 ↔ 企微成员配对与员工手机号维护
 * - binding.*：渠道绑定查询（按顾客搜索）、绑定历史链、代客换绑（12 个月 2 次）
 * - storeVisit.* / settlement.*：到店单（source=STORE_COUPON）与门店应结凭证只读流水
 * 权限统一走 channel:read / channel:update（导航三页同权）。
 */

const listQuerySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    search: z.string().trim().max(100).optional(),
    where: z.any().optional(),
    orderBy: z.any().optional(),
  })
  .optional();

const emptyInput = z.object({}).optional();

/**
 * dataProvider 会把 SearchBar 的 contains 过滤拼成 where.search.contains，
 * 也兼容直接传 search（与 coupon router 同口径）。
 */
function takeSearch(input?: {
  search?: string;
  where?: Record<string, unknown>;
}): string | undefined {
  const raw =
    input?.search ?? (input?.where as any)?.search?.contains ?? (input?.where as any)?.search;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

export const channelRouter = router({
  // ─── 美导与门店（item 124，只读透传 mono guide_stores）────────

  guide: router({
    /** 美导与门店只读查询：美导列表 + 下辖有效门店（dealerId / keyword 可选过滤） */
    stores: permissionProcedure('channel', 'read')
      .input(
        z
          .object({
            dealerId: z.number().int().positive().optional(),
            keyword: z.string().trim().max(64).optional(),
          })
          .optional(),
      )
      .query(({ input }) =>
        getChannelGuideStoresService().list({
          dealerId: input?.dealerId,
          keyword: input?.keyword ? input.keyword : undefined,
        }),
      ),
  }),

  // ─── 美容师配对 ─────────────────────────────────────────────

  /** 配对报表（C1 原有口径：在册美容师已配对/未配对明细与原因） */
  pairingReport: permissionProcedure('channel', 'read')
    .input(emptyInput)
    .query(() => getChannelPairingService().getReport()),

  /** 管理端配对列表：已配对明细（含命中方式）+ 未配对明细（含原因） */
  pairingList: permissionProcedure('channel', 'read')
    .input(emptyInput)
    .query(() => getChannelPairingService().getPairingList()),

  /** 手工指认候选：在册企微成员 */
  pairingEmployees: permissionProcedure('channel', 'read')
    .input(emptyInput)
    .query(({ ctx }) =>
      ctx.prisma.employee.findMany({
        where: { isActive: true },
        select: { id: true, name: true, wecomUserid: true, phone: true, title: true },
        orderBy: [{ sort: 'asc' }, { createdAt: 'desc' }],
      }),
    ),

  /** 按手机号自动配对一轮（返回本次结果与最新报表） */
  autoPair: permissionProcedure('channel', 'update')
    .input(emptyInput)
    .mutation(() => getChannelPairingService().autoPair()),

  /** 手工指认 / 改配 */
  assignPairing: permissionProcedure('channel', 'update')
    .input(AssignStoreStaffPairingSchema)
    .mutation(({ input }) => getChannelPairingService().assign(input.staffId, input.employeeId)),

  /** 从企微通讯录同步员工手机号（缺失/失败在报表里可见） */
  syncEmployeePhones: permissionProcedure('channel', 'update')
    .input(emptyInput)
    .mutation(() => {
      getMasterDataGuardService().assertDomainEditable('ORG_PERSON', 'syncEmployeePhones');
      return getEmployeeService().syncPhonesFromWecom();
    }),

  /** 员工手机号手工维护（配对钥匙；null = 清空） */
  updateEmployeePhone: permissionProcedure('channel', 'update')
    .input(UpdateEmployeePhoneSchema)
    .mutation(({ input }) => {
      // 手机号属主数据身份属性（ORG_PERSON），同时参与门店美容师配对钥匙（STORE_DEALER）
      const guard = getMasterDataGuardService();
      if (guard.isMono('ORG_PERSON')) {
        throw guard.readonlyError('ORG_PERSON', { action: 'updateEmployeePhone' });
      }
      if (guard.isMono('STORE_DEALER')) {
        throw guard.readonlyError('STORE_DEALER', { action: 'updateEmployeePhone' });
      }
      return getChannelPairingService().setEmployeePhone(input.employeeId, input.phone);
    }),

  // ─── 企微部门 ↔ 门店映射（区域码强化；批量活码的归属依据）───

  /** 全量部门映射列表（含名称建议与在职成员数） */
  wecomDeptMappings: permissionProcedure('channel', 'read')
    .input(emptyInput)
    .query(() => getWecomDeptMappingService().list()),

  /** 绑定部门 → 门店（仅未绑定的部门；改绑先解绑） */
  wecomDeptBind: permissionProcedure('channel', 'update')
    .input(z.object({ deptId: z.number().int(), storeId: z.string().min(1) }))
    .mutation(({ input }) => getWecomDeptMappingService().bind(input.deptId, input.storeId)),

  /** 解绑（幂等） */
  wecomDeptUnbind: permissionProcedure('channel', 'update')
    .input(z.object({ deptId: z.number().int() }))
    .mutation(({ input }) => getWecomDeptMappingService().unbind(input.deptId)),

  // ─── 美容师离职交接（P0，管理端人工确认闸门）──────────────

  handover: router({
    /** 下拉候选：在职 StoreStaff 与在职 Employee */
    options: permissionProcedure('channel', 'read')
      .input(emptyInput)
      .query(() => getBeauticianHandoverService().options()),

    /** 预览（dry-run）：影响面计数与样例、未结分账/积分展示（只读，不迁移） */
    preview: permissionProcedure('channel', 'read')
      .input(BeauticianHandoverInputSchema)
      .query(({ input }) => getBeauticianHandoverService().preview(input)),

    /** 正式执行：迁移绑定/归属/顾问分配/待办并停用离职身份（幂等，写审计事件） */
    execute: permissionProcedure('channel', 'update')
      .input(ExecuteBeauticianHandoverSchema)
      .mutation(({ ctx, input }) =>
        getBeauticianHandoverService().execute(input, ctx.user?.id ?? 'unknown'),
      ),
  }),

  // ─── 渠道绑定 ───────────────────────────────────────────────

  binding: router({
    /** 按顾客搜索绑定（默认 ACTIVE；status/source 可筛选） */
    getMany: permissionProcedure('channel', 'read')
      .input(listQuerySchema)
      .query(({ input }) => {
        const parsedStatus = ChannelBindingStatusSchema.safeParse(input?.where?.status);
        const parsedSource = ChannelBindingSourceSchema.safeParse(input?.where?.source);
        return getChannelBindingService().listForAdmin({
          page: input?.page ?? 1,
          pageSize: input?.limit ?? input?.pageSize ?? 10,
          search: takeSearch(input),
          status: parsedStatus.success ? parsedStatus.data : undefined,
          source: parsedSource.success ? parsedSource.data : undefined,
        });
      }),

    /** 某顾客的绑定历史链（REPLACED/ENDED，replacedById 串联下一条） */
    history: permissionProcedure('channel', 'read')
      .input(z.object({ userId: z.string().min(1) }))
      .query(({ input }) => getChannelBindingService().historyForAdmin(input.userId)),

    /** 代客换绑：与顾客自助同一套限次校验，来源记 ADMIN */
    rebind: permissionProcedure('channel', 'update')
      .input(AdminRebindChannelBindingSchema)
      .mutation(({ input }) =>
        getChannelBindingService().rebind(input.userId, input.storeId, 'ADMIN'),
      ),
  }),

  // ─── 专属顾问（美容师下挂，只读）─────────────────────────────

  advisor: router({
    /** 按美容师汇总下挂已加企微用户（ACTIVE 绑定 + storeStaffId 非空） */
    listWithCustomers: permissionProcedure('channel', 'read')
      .input(
        z
          .object({
            page: z.number().int().positive().optional(),
            limit: z.number().int().positive().optional(),
            pageSize: z.number().int().positive().optional(),
            search: z.string().trim().max(100).optional(),
          })
          .optional(),
      )
      .query(({ input }) =>
        getChannelBindingService().listAdvisorsWithCustomers({
          page: input?.page ?? 1,
          pageSize: input?.limit ?? input?.pageSize ?? 10,
          search: input?.search,
        }),
      ),

    /** 单个美容师下挂用户名单（storeStaffId 直查，或 employeeId 反查配对的 StoreStaff） */
    customers: permissionProcedure('channel', 'read')
      .input(
        z.object({
          storeStaffId: z.string().min(1).optional(),
          employeeId: z.string().min(1).optional(),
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
  }),

  // ─── 到店单（source=STORE_COUPON）───────────────────────────

  storeVisit: router({
    getMany: permissionProcedure('channel', 'read')
      .input(listQuerySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;

        const where: any = { source: 'STORE_COUPON' };
        const parsedStatus = OrderStatusSchema.safeParse(input?.where?.status);
        if (parsedStatus.success) where.status = parsedStatus.data;
        const search = takeSearch(input);
        if (search) where.orderNo = { contains: search, mode: 'insensitive' };

        const [items, total] = await Promise.all([
          ctx.prisma.order.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: { createdAt: 'desc' },
            include: {
              store: { select: { id: true, name: true, address: true } },
              user: { select: { id: true, username: true, nickname: true, phone: true } },
              product: { select: { id: true, name: true } },
              discountCoupon: {
                select: {
                  id: true,
                  status: true,
                  template: {
                    select: {
                      id: true,
                      name: true,
                      storeSettlementFen: true,
                      displayPriceFen: true,
                    },
                  },
                },
              },
              settlementRecord: {
                select: {
                  id: true,
                  amountFen: true,
                  status: true,
                  createdAt: true,
                  storeStaff: { select: { id: true, name: true } },
                },
              },
            },
          }),
          ctx.prisma.order.count({ where }),
        ]);

        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),

    getOne: permissionProcedure('channel', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const order = await ctx.prisma.order.findFirst({
          where: { id: input.id, source: 'STORE_COUPON' },
          include: {
            store: { select: { id: true, name: true, address: true } },
            user: { select: { id: true, username: true, nickname: true, phone: true } },
            discountCoupon: {
              select: {
                id: true,
                status: true,
                template: { select: { id: true, name: true } },
              },
            },
            settlementRecord: {
              select: {
                id: true,
                amountFen: true,
                status: true,
                createdAt: true,
                storeStaff: { select: { id: true, name: true } },
              },
            },
          },
        });
        if (!order)
          throw new NotFoundBusinessException('StoreVisitOrder', input.id, ErrorCodes.NOT_FOUND);
        return order;
      }),
  }),

  // ─── 门店应结凭证（只读流水，M5 对账前不入账）──────────────

  settlement: router({
    getMany: permissionProcedure('channel', 'read')
      .input(listQuerySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;

        const where: any = {};
        const rawStatus = input?.where?.status;
        if (rawStatus === 'PENDING') where.status = 'PENDING';
        if (typeof input?.where?.storeId === 'string' && input.where.storeId) {
          where.storeId = input.where.storeId;
        }
        const search = takeSearch(input);
        if (search) where.order = { orderNo: { contains: search, mode: 'insensitive' } };

        const [items, total] = await Promise.all([
          ctx.prisma.storeSettlementRecord.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: { createdAt: 'desc' },
            include: {
              store: { select: { id: true, name: true } },
              order: { select: { id: true, orderNo: true, status: true } },
              coupon: {
                select: {
                  id: true,
                  token: true,
                  template: { select: { id: true, name: true } },
                },
              },
              storeStaff: { select: { id: true, name: true } },
            },
          }),
          ctx.prisma.storeSettlementRecord.count({ where }),
        ]);

        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),
  }),
});
