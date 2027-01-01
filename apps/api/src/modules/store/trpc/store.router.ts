import { z } from 'zod';
import { CreateStoreSchema, UpdateStoreSchema } from '@meiliclub/shared';
import { router, permissionProcedure, getMasterDataGuardService } from '../../../trpc/trpc';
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

/**
 * 门店管理：软删 CRUD（保留历史订单归属引用），对齐 gift 先例的手写软删路由。
 * 收银台（pos.router）消费 getMany + where { status: 'ACTIVE' } 做门店下拉，不另设端点。
 */
export const storeRouter = router({
  getMany: permissionProcedure('store', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;

      const where: any = input?.where && typeof input.where === 'object' ? { ...input.where } : {};
      where.deletedAt = null;
      if (input?.search) {
        where.name = { contains: input.search, mode: 'insensitive' };
      }

      const [items, total] = await Promise.all([
        ctx.prisma.store.findMany({
          where,
          include: { liveCode: { select: { id: true, name: true, status: true } } },
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || [{ sort: 'asc' }, { createdAt: 'desc' }],
        }),
        ctx.prisma.store.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  getOne: permissionProcedure('store', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const store = await ctx.prisma.store.findUnique({ where: { id: input.id } });
      if (!store || store.deletedAt)
        throw new NotFoundBusinessException('Store', input.id, ErrorCodes.NOT_FOUND);
      return store;
    }),

  /**
   * 门店 360 只读详情（/stores/:id）：
   * 支持门店主键 id 与 `ext:<externalId>`（门店健康度下钻），
   * 聚合中台档案、所属经销商、店内美容师与企微配对、关联企微部门、绑定活码、商户进件与关键计数。
   */
  getDetail: permissionProcedure('store', 'read')
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const rawId = input.id.trim();
      let where: { id: string } | { externalId: number } = { id: rawId };
      if (rawId.startsWith('ext:')) {
        const extId = Number(rawId.slice(4));
        if (!Number.isInteger(extId) || extId <= 0) {
          throw new NotFoundBusinessException('Store', input.id, ErrorCodes.NOT_FOUND);
        }
        where = { externalId: extId };
      }

      const store = await ctx.prisma.store.findUnique({
        where,
        include: {
          dealer: {
            select: {
              id: true,
              externalId: true,
              dealerCode: true,
              name: true,
              level: true,
              phone: true,
              contact: true,
              province: true,
              city: true,
              district: true,
              isActive: true,
            },
          },
          liveCode: {
            select: {
              id: true,
              name: true,
              state: true,
              status: true,
              qrUrl: true,
              scene: true,
              memberUserids: true,
            },
          },
          storeGroupCode: {
            select: {
              id: true,
              name: true,
              state: true,
              status: true,
              qrUrl: true,
              autoCreateRoom: true,
              roomBaseName: true,
              roomBaseId: true,
              seedChatIds: true,
              updatedAt: true,
              chats: {
                orderBy: [{ isSeed: 'desc' }, { createdAt: 'asc' }],
                select: {
                  id: true,
                  chatId: true,
                  name: true,
                  ownerUserid: true,
                  memberCount: true,
                  customerCount: true,
                  isSeed: true,
                  status: true,
                  syncedAt: true,
                },
              },
            },
          },
          staff: {
            orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
            select: {
              id: true,
              externalId: true,
              salerCode: true,
              name: true,
              phone: true,
              status: true,
              isActive: true,
              employeeId: true,
              sourceUpdatedAt: true,
              employee: {
                select: {
                  id: true,
                  name: true,
                  wecomUserid: true,
                  phone: true,
                  isActive: true,
                },
              },
            },
          },
          merchant: {
            select: {
              id: true,
              ownerType: true,
              merchantShortname: true,
              merchantFullName: true,
              servicePhone: true,
              subMchid: true,
              applyState: true,
              signState: true,
              profitSharingStatus: true,
              brandStoreJoined: true,
              isDirectOperated: true,
              bindSource: true,
              updatedAt: true,
              applyments: {
                orderBy: { createdAt: 'desc' },
                take: 3,
                select: {
                  id: true,
                  businessCode: true,
                  applymentId: true,
                  state: true,
                  stateDesc: true,
                  submittedAt: true,
                  finishedAt: true,
                },
              },
            },
          },
        },
      });

      if (!store || store.deletedAt) {
        throw new NotFoundBusinessException('Store', input.id, ErrorCodes.NOT_FOUND);
      }

      const [wecomDepts, activeBindingCount, orderCount] = await Promise.all([
        ctx.prisma.wecomDepartment.findMany({
          where: { storeId: store.id },
          orderBy: [{ parentId: 'asc' }, { order: 'asc' }],
          select: {
            deptId: true,
            name: true,
            parentId: true,
            syncedAt: true,
          },
        }),
        ctx.prisma.channelBinding.count({
          where: { storeId: store.id, status: 'ACTIVE' },
        }),
        ctx.prisma.order.count({
          where: { storeId: store.id },
        }),
      ]);

      const deptIds = wecomDepts.map((d) => d.deptId);
      const deptEmpCounts = deptIds.length
        ? await ctx.prisma.employee.groupBy({
            by: ['wecomDeptId'],
            where: { isActive: true, wecomDeptId: { in: deptIds } },
            _count: { _all: true },
          })
        : [];
      const countByDept = new Map(
        deptEmpCounts
          .filter((r) => r.wecomDeptId !== null)
          .map((r) => [r.wecomDeptId as number, r._count._all]),
      );

      const staffList = store.staff ?? [];
      const activeStaff = staffList.filter((s) => s.isActive);
      const pairedStaffCount = activeStaff.filter((s) => s.employeeId != null).length;

      return {
        ...store,
        wecomDepartments: wecomDepts.map((d) => ({
          ...d,
          employeeCount: countByDept.get(d.deptId) ?? 0,
        })),
        counts: {
          staffTotal: staffList.length,
          staffActive: activeStaff.length,
          staffPaired: pairedStaffCount,
          activeBindings: activeBindingCount,
          orders: orderCount,
          wecomDepts: wecomDepts.length,
        },
      };
    }),

  create: permissionProcedure('store', 'create')
    .input(z.object({ data: CreateStoreSchema }))
    .mutation(async ({ ctx, input }) => {
      return ctx.prisma.store.create({
        data: { ...input.data, createdById: ctx.user?.id },
      });
    }),

  update: permissionProcedure('store', 'update')
    .input(z.object({ id: z.string(), data: UpdateStoreSchema }))
    .mutation(async ({ ctx, input }) => {
      // 主数据托管（item 234）：MONO 下同步门店（externalId 非空）整行只读；本地手工门店放行
      const guard = getMasterDataGuardService();
      if (guard.isMono('STORE_DEALER')) {
        const existing = await ctx.prisma.store.findUnique({
          where: { id: input.id },
          select: { externalId: true },
        });
        if (existing?.externalId != null) {
          throw guard.readonlyError('STORE_DEALER', { action: 'update', conflictIds: [input.id] });
        }
      }
      return ctx.prisma.store.update({ where: { id: input.id }, data: input.data });
    }),

  /** 软删（门店不物理删除，历史订单的 storeId 归属保留） */
  delete: permissionProcedure('store', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const guard = getMasterDataGuardService();
      if (guard.isMono('STORE_DEALER')) {
        const existing = await ctx.prisma.store.findUnique({
          where: { id: input.id },
          select: { externalId: true },
        });
        if (existing?.externalId != null) {
          throw guard.readonlyError('STORE_DEALER', { action: 'delete', conflictIds: [input.id] });
        }
      }
      return ctx.prisma.store.update({
        where: { id: input.id },
        data: { deletedAt: new Date(), status: 'INACTIVE' },
      });
    }),

  deleteMany: permissionProcedure('store', 'delete')
    .input(z.object({ ids: z.array(z.string()) }))
    .mutation(async ({ ctx, input }) => {
      const guard = getMasterDataGuardService();
      if (guard.isMono('STORE_DEALER')) {
        const synced = await ctx.prisma.store.findMany({
          where: { id: { in: input.ids }, externalId: { not: null } },
          select: { id: true },
        });
        if (synced.length > 0) {
          throw guard.readonlyError('STORE_DEALER', {
            action: 'deleteMany',
            conflictIds: synced.map((s) => s.id),
          });
        }
      }
      return ctx.prisma.store.updateMany({
        where: { id: { in: input.ids } },
        data: { deletedAt: new Date(), status: 'INACTIVE' },
      });
    }),
});
