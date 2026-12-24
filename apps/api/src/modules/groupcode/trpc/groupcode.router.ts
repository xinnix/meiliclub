import { z } from 'zod';
import {
  CreateStoreGroupCodeSchema,
  StoreGroupCodeStatusSchema,
  UpdateStoreGroupCodeSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure, getStoreGroupCodeService } from '../../../trpc/trpc';
import { summarizeGroupChats } from '../services/store-group-code.service';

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

const groupCodeInclude = {
  store: { select: { id: true, name: true, status: true } },
  chats: { orderBy: [{ isSeed: 'desc' }, { createdAt: 'asc' }] },
} as const;

/** 附群统计（当前正常群数/总人数/客户数/种子群数） */
function mapGroupCode(record: any) {
  const chats = Array.isArray(record.chats) ? record.chats : [];
  const seedChatIds = Array.isArray(record.seedChatIds) ? record.seedChatIds : [];
  return {
    ...record,
    seedCount: seedChatIds.length,
    ...summarizeGroupChats(chats),
  };
}

/**
 * 门店客户群（群活码）管理
 * 一店一个企微「客户群-加入群聊」码（scene=2），满员自动建群；
 * 手写 router：CRUD 联动企微 add/get/update/del_join_way 与同步，工厂无法覆盖。
 */
export const storeGroupCodeRouter = router({
  getMany: permissionProcedure('groupcode', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;

      const where: any = input?.where && typeof input.where === 'object' ? { ...input.where } : {};
      // StandardListPage 的搜索字段经 dataProvider 落在 where.search（contains）；
      // 兼容直接传 input.search 的旧形状；剥离非 Prisma 键避免验证错误
      const search =
        input?.search ?? (typeof where.search === 'string' ? where.search : where.search?.contains);
      delete where.search;
      if (search) {
        where.OR = [
          { name: { contains: search, mode: 'insensitive' } },
          { state: { contains: search, mode: 'insensitive' } },
          { store: { name: { contains: search, mode: 'insensitive' } } },
        ];
      }

      const [items, total] = await Promise.all([
        ctx.prisma.storeGroupCode.findMany({
          where,
          include: groupCodeInclude,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || [{ createdAt: 'desc' }],
        }),
        ctx.prisma.storeGroupCode.count({ where }),
      ]);

      return {
        items: items.map(mapGroupCode),
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
      };
    }),

  getOne: permissionProcedure('groupcode', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const record = await ctx.prisma.storeGroupCode.findUnique({
        where: { id: input.id },
        include: groupCodeInclude,
      });
      return record ? mapGroupCode(record) : record;
    }),

  /** 门店候选（新建下拉）：未软删门店 + 是否已配置群码标记 */
  listStoreCandidates: permissionProcedure('groupcode', 'read')
    .input(z.object({}).optional())
    .query(async ({ ctx }) => {
      const stores = await ctx.prisma.store.findMany({
        where: { deletedAt: null },
        select: {
          id: true,
          name: true,
          status: true,
          province: true,
          city: true,
          district: true,
          storeGroupCode: { select: { id: true, name: true, status: true } },
        },
        orderBy: { name: 'asc' },
      });
      return {
        items: stores.map((s: any) => ({
          id: s.id,
          storeId: s.id,
          storeName: s.name,
          status: s.status,
          province: s.province ?? null,
          city: s.city ?? null,
          district: s.district ?? null,
          hasGroupCode: Boolean(s.storeGroupCode),
          groupCodeId: s.storeGroupCode?.id ?? null,
          groupCodeName: s.storeGroupCode?.name ?? null,
        })),
      };
    }),

  /** 拉取该门店可选种子群（按在职员工企微 userid → groupchat/list + get） */
  listCandidateChats: permissionProcedure('groupcode', 'read')
    .input(z.object({ storeId: z.string().min(1) }))
    .query(async ({ input }) => {
      return getStoreGroupCodeService().listCandidateChats(input.storeId);
    }),

  create: permissionProcedure('groupcode', 'create')
    .input(z.object({ data: CreateStoreGroupCodeSchema }))
    .mutation(async ({ ctx, input }) => {
      return getStoreGroupCodeService().createWithWecom(input.data, ctx.user?.id);
    }),

  update: permissionProcedure('groupcode', 'update')
    .input(z.object({ id: z.string(), data: UpdateStoreGroupCodeSchema }))
    .mutation(async ({ ctx, input }) => {
      return getStoreGroupCodeService().updateWithWecom(input.id, input.data, ctx.user?.id);
    }),

  delete: permissionProcedure('groupcode', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input }) => {
      return getStoreGroupCodeService().remove(input.id);
    }),

  setStatus: permissionProcedure('groupcode', 'update')
    .input(z.object({ id: z.string(), status: StoreGroupCodeStatusSchema }))
    .mutation(async ({ ctx, input }) => {
      return getStoreGroupCodeService().setStatus(input.id, input.status, ctx.user?.id);
    }),

  /** 手动同步该配置的客户群快照 */
  sync: permissionProcedure('groupcode', 'update')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input }) => {
      return getStoreGroupCodeService().syncOne(input.id);
    }),
});
