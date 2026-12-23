import { z } from 'zod';
import {
  AreaCodeStatusSchema,
  CreateAreaCodeSchema,
  UpdateAreaCodeSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure, getAreaCodeService } from '../../../trpc/trpc';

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

const storeCandidatesSchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    search: z.string().optional(),
    province: z.string().optional(),
    city: z.string().optional(),
    district: z.string().optional(),
  })
  .optional();

const memberStoresInclude = {
  select: {
    storeId: true,
    store: {
      select: {
        id: true,
        name: true,
        province: true,
        city: true,
        district: true,
      },
    },
  },
} as const;

/** 区域码类型推导：有门店成员 = 区域码；无成员 = 系统保留的默认全局码 */
function deriveKind(memberCount: number): 'REGION' | 'LEGACY_GLOBAL' {
  return memberCount > 0 ? 'REGION' : 'LEGACY_GLOBAL';
}

function mapMemberStores(rows: any[] | undefined) {
  return (rows ?? []).map((m) => ({
    id: m.storeId,
    storeId: m.storeId,
    name: m.store?.name ?? null,
    storeName: m.store?.name ?? null,
    province: m.store?.province ?? null,
    city: m.store?.city ?? null,
    district: m.store?.district ?? null,
  }));
}

/**
 * 区域码管理
 * - 区域码 = 多个门店聚合（扫码先到区域落地页）
 * - 默认全局码 = 系统保留一张（无成员，全国就近匹配），不可删除、可改名/启停
 * 手写 router：create 由服务端生成 code、getQr 按需出二维码，工厂无法覆盖
 */
export const areaCodeRouter = router({
  getMany: permissionProcedure('areacode', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;

      const where: any = input?.where && typeof input.where === 'object' ? { ...input.where } : {};
      // StandardListPage 的搜索字段经 dataProvider 落在 where.search（contains），
      // 兼容直接传 input.search 的旧形状；剥离非 Prisma 键避免验证错误
      const search =
        input?.search ?? (typeof where.search === 'string' ? where.search : where.search?.contains);
      delete where.search;
      if (search) {
        where.OR = [
          { name: { contains: search, mode: 'insensitive' } },
          { code: { contains: search, mode: 'insensitive' } },
        ];
      }

      const [items, total] = await Promise.all([
        ctx.prisma.areaCode.findMany({
          where,
          include: {
            _count: { select: { scans: true, memberStores: true } },
            memberStores: memberStoresInclude,
          },
          skip: (page - 1) * pageSize,
          take: pageSize,
          // 默认全局码（成员数为 0）置顶，其余按创建时间倒序
          orderBy: input?.orderBy || [{ memberStores: { _count: 'asc' } }, { createdAt: 'desc' }],
        }),
        ctx.prisma.areaCode.count({ where }),
      ]);
      return {
        items: items.map(({ _count, memberStores, ...item }: any) => {
          const memberCount = _count.memberStores;
          const memberStoreList = mapMemberStores(memberStores);
          return {
            ...item,
            scanCount: _count.scans,
            storeCount: memberCount,
            kind: deriveKind(memberCount),
            isDefaultGlobal: memberCount === 0,
            storeIds: memberStoreList.map((m) => m.storeId),
            memberStores: memberStoreList,
          };
        }),
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
      };
    }),

  getOne: permissionProcedure('areacode', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const record: any = await ctx.prisma.areaCode.findUnique({
        where: { id: input.id },
        include: { memberStores: memberStoresInclude },
      });
      if (!record) return record;
      const { memberStores, ...item } = record;
      const memberCount = memberStores?.length ?? 0;
      const memberStoreList = mapMemberStores(memberStores);
      return {
        ...item,
        storeCount: memberCount,
        kind: deriveKind(memberCount),
        isDefaultGlobal: memberCount === 0,
        storeIds: memberStoreList.map((m) => m.storeId),
        memberStores: memberStoreList,
      };
    }),

  create: permissionProcedure('areacode', 'create')
    .input(z.object({ data: CreateAreaCodeSchema }))
    .mutation(async ({ ctx, input }) => {
      return getAreaCodeService().createAreaCode(input.data, ctx.user?.id);
    }),

  update: permissionProcedure('areacode', 'update')
    .input(z.object({ id: z.string(), data: UpdateAreaCodeSchema }))
    .mutation(async ({ ctx, input }) => {
      return getAreaCodeService().updateAreaCode(input.id, input.data, ctx.user?.id);
    }),

  delete: permissionProcedure('areacode', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input }) => {
      return getAreaCodeService().removeAreaCode(input.id);
    }),

  deleteMany: permissionProcedure('areacode', 'delete')
    .input(z.object({ ids: z.array(z.string()) }))
    .mutation(async ({ input }) => {
      return getAreaCodeService().removeMany(input.ids);
    }),

  setStatus: permissionProcedure('areacode', 'update')
    .input(z.object({ id: z.string(), status: AreaCodeStatusSchema }))
    .mutation(async ({ ctx, input }) => {
      return getAreaCodeService().setStatus(input.id, input.status, ctx.user?.id);
    }),

  /** 按需生成落地页二维码 PNG dataURL（即生成即下载不落库） */
  getQr: permissionProcedure('areacode', 'read')
    .input(z.object({ code: z.string() }))
    .mutation(async ({ input }) => {
      return getAreaCodeService().getQr(input.code);
    }),

  /**
   * 区域码选店数据源：只列营业中、未软删且绑定启用中活码的门店。
   * 省/市/区为可选多级筛选条件（可只选任意一级），支持关键字搜索与服务端分页。
   */
  listStoreCandidates: permissionProcedure('areacode', 'read')
    .input(storeCandidatesSchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;
      const search = input?.search?.trim();

      const baseWhere: any = {
        deletedAt: null,
        status: 'ACTIVE',
        liveCodeId: { not: null },
        liveCode: { status: 'ACTIVE' },
      };
      const where: any = { ...baseWhere };
      if (input?.province) where.province = input.province;
      if (input?.city) where.city = input.city;
      if (input?.district) where.district = input.district;
      if (search) {
        where.OR = [
          { name: { contains: search, mode: 'insensitive' } },
          { address: { contains: search, mode: 'insensitive' } },
        ];
      }

      const [rows, total, allScopedStores] = await Promise.all([
        ctx.prisma.store.findMany({
          where,
          select: {
            id: true,
            name: true,
            province: true,
            city: true,
            district: true,
            address: true,
          },
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: [{ name: 'asc' }],
        }),
        ctx.prisma.store.count({ where }),
        ctx.prisma.store.findMany({
          where: baseWhere,
          select: { province: true, city: true, district: true },
        }),
      ]);

      return {
        items: rows.map((s: any) => ({
          id: s.id,
          storeId: s.id,
          storeName: s.name,
          province: s.province ?? null,
          city: s.city ?? null,
          district: s.district ?? null,
          address: s.address ?? null,
          liveCodeActive: true,
        })),
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
        regionOptions: allScopedStores
          .map((s: any) => ({
            province: s.province ?? null,
            city: s.city ?? null,
            district: s.district ?? null,
          }))
          .filter((o: any) => o.province || o.city || o.district),
      };
    }),
});
