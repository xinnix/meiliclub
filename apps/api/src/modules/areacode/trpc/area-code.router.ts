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

const storeCodeCandidatesSchema = z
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

const memberStoreCodesInclude = {
  select: {
    storeCodeId: true,
    storeCode: {
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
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
    },
  },
} as const;

/** 区域码/门店码类型推导：storeId 非空 = 门店码；否则看是否含门店码成员 */
function deriveKind(storeId: string | null | undefined, memberCount: number): string {
  if (storeId) return 'STORE';
  return memberCount > 0 ? 'REGION' : 'LEGACY_GLOBAL';
}

function mapMemberStoreCodes(rows: any[] | undefined) {
  return (rows ?? []).map((m) => ({
    id: m.storeCodeId,
    code: m.storeCode?.code ?? null,
    name: m.storeCode?.name ?? null,
    status: m.storeCode?.status ?? null,
    storeId: m.storeCode?.store?.id ?? null,
    storeName: m.storeCode?.store?.name ?? null,
    province: m.storeCode?.store?.province ?? null,
    city: m.storeCode?.store?.city ?? null,
    district: m.storeCode?.store?.district ?? null,
  }));
}

/**
 * 区域码 / 门店码管理
 * - 区域码 = 多个门店码聚合（扫码先到区域落地页）
 * - 门店码 = 一店一张（扫码直达本店）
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
      const kindFilter = where.kind;
      delete where.kind;
      if (kindFilter === 'STORE') {
        where.storeId = { not: null };
      } else if (kindFilter === 'REGION') {
        where.storeId = null;
        where.memberStoreCodes = { some: {} };
      } else if (kindFilter === 'LEGACY_GLOBAL') {
        where.storeId = null;
        where.memberStoreCodes = { none: {} };
      }

      const [items, total] = await Promise.all([
        ctx.prisma.areaCode.findMany({
          where,
          include: {
            _count: { select: { scans: true, memberStoreCodes: true } },
            store: { select: { id: true, name: true } },
            memberStoreCodes: memberStoreCodesInclude,
          },
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || [{ createdAt: 'desc' }],
        }),
        ctx.prisma.areaCode.count({ where }),
      ]);
      return {
        items: items.map(({ _count, store, memberStoreCodes, ...item }: any) => ({
          ...item,
          scanCount: _count.scans,
          storeCount: _count.memberStoreCodes,
          storeName: store?.name ?? null,
          kind: deriveKind(item.storeId, _count.memberStoreCodes),
          storeCodeIds: (memberStoreCodes ?? []).map((m: any) => m.storeCodeId),
          memberStoreCodes: mapMemberStoreCodes(memberStoreCodes),
        })),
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
        include: {
          store: { select: { id: true, name: true } },
          memberStoreCodes: memberStoreCodesInclude,
        },
      });
      if (!record) return record;
      const { memberStoreCodes, ...item } = record;
      return {
        ...item,
        kind: deriveKind(record.storeId, memberStoreCodes?.length ?? 0),
        storeCodeIds: (memberStoreCodes ?? []).map((m: any) => m.storeCodeId),
        memberStoreCodes: mapMemberStoreCodes(memberStoreCodes),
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

  /** 批量生成固定门店码（一店一张幂等；候选=营业中且绑定启用中活码） */
  batchCreateForStores: permissionProcedure('areacode', 'create')
    .input(z.object({}).optional())
    .mutation(({ ctx }) => getAreaCodeService().batchCreateForStores(ctx.user?.id)),

  /**
   * 区域码选店数据源：只列已生成启用门店码的门店。
   * 省/市/区为可选多级筛选条件（可只选任意一级），支持关键字搜索与服务端分页。
   */
  listStoreCodeCandidates: permissionProcedure('areacode', 'read')
    .input(storeCodeCandidatesSchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;
      const search = input?.search?.trim();

      const storeWhere: any = {
        deletedAt: null,
        status: 'ACTIVE',
      };
      if (input?.province) storeWhere.province = input.province;
      if (input?.city) storeWhere.city = input.city;
      if (input?.district) storeWhere.district = input.district;

      const where: any = {
        storeId: { not: null },
        status: 'ACTIVE',
        store: { is: storeWhere },
      };
      if (search) {
        where.OR = [
          { name: { contains: search, mode: 'insensitive' } },
          { code: { contains: search, mode: 'insensitive' } },
          { store: { is: { name: { contains: search, mode: 'insensitive' } } } },
        ];
      }

      const [rows, total, allScopedStores] = await Promise.all([
        ctx.prisma.areaCode.findMany({
          where,
          include: {
            store: {
              select: {
                id: true,
                name: true,
                province: true,
                city: true,
                district: true,
                address: true,
                status: true,
                liveCode: { select: { status: true } },
              },
            },
          },
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: [{ store: { name: 'asc' } }, { createdAt: 'desc' }],
        }),
        ctx.prisma.areaCode.count({ where }),
        ctx.prisma.areaCode.findMany({
          where: {
            storeId: { not: null },
            status: 'ACTIVE',
            store: { is: { deletedAt: null, status: 'ACTIVE' } },
          },
          select: { store: { select: { province: true, city: true, district: true } } },
        }),
      ]);

      return {
        items: rows.map((row: any) => ({
          id: row.id,
          code: row.code,
          name: row.name,
          storeId: row.store?.id ?? null,
          storeName: row.store?.name ?? null,
          province: row.store?.province ?? null,
          city: row.store?.city ?? null,
          district: row.store?.district ?? null,
          address: row.store?.address ?? null,
          liveCodeActive: row.store?.liveCode?.status === 'ACTIVE',
        })),
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
        regionOptions: allScopedStores
          .map((r: any) => ({
            province: r.store?.province ?? null,
            city: r.store?.city ?? null,
            district: r.store?.district ?? null,
          }))
          .filter((o: any) => o.province || o.city || o.district),
      };
    }),
});
