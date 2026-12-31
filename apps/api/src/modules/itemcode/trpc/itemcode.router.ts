import { z } from 'zod';
import type { DictType } from '@meiliclub/shared';
import {
  router,
  permissionProcedure,
  getItemcodeClientService,
  getItemcodeDictSyncService,
  getItemcodeEventInboxService,
  getPersonMasterSyncService,
} from '../../../trpc/trpc';

/**
 * 一物一码对接：管理端看同步状态、手动触发同步、查看同步字典条目。
 * 凭据与开关在「平台参数 → 一物一码」（setting:itemcode 域），不在本路由。
 *
 * 字典四个 list 方法是只读缓存视图（数据源在中台，本地编辑会被下次同步覆盖）：
 * 前端 StandardListPage 走 dataProvider 的 meta.method 分支，
 * 入参 { page, limit, ...搜索字段 }，返回 { items, total }。
 */

/** 分页查询组装（搜索字段由调用方拼进 where） */
async function paged(
  prisma: any,
  model: string,
  { page, limit }: { page?: number; limit?: number },
  where: Record<string, any>,
  orderBy: Record<string, any>,
  include?: Record<string, any>,
): Promise<{ items: any[]; total: number }> {
  const pageNo = page ?? 1;
  const pageSize = limit ?? 10;
  const [items, total] = await Promise.all([
    prisma[model].findMany({
      where,
      include,
      skip: (pageNo - 1) * pageSize,
      take: pageSize,
      orderBy,
    }),
    prisma[model].count({ where }),
  ]);
  return { items, total };
}

export const itemcodeRouter = router({
  /** 三类字典的游标/最近同步结果 + 配置就绪情况 */
  syncStatus: permissionProcedure('itemcode', 'read').query(async () => {
    return getItemcodeDictSyncService().statusView();
  }),

  /** 手动触发同步（增量或全量校对） */
  triggerSync: permissionProcedure('itemcode', 'update')
    .input(
      z.object({
        dictType: z.enum(['dealers', 'experts', 'products']),
        mode: z.enum(['incremental', 'full']),
      }),
    )
    .mutation(async ({ input }) => {
      const sync = getItemcodeDictSyncService();
      const outcome =
        input.mode === 'full'
          ? await sync.syncFullCheck(input.dictType as DictType)
          : await sync.syncIncremental(input.dictType as DictType);
      return outcome;
    }),

  /** 人员主档增量对账（组织人员主数据收口 P0；只补空不覆盖，冲突进人工清单） */
  reconcilePersonMaster: permissionProcedure('itemcode', 'update').mutation(async () => {
    return getPersonMasterSyncService().reconcileFromApi();
  }),

  /** 经销商字典（只读缓存视图） */
  dealers: permissionProcedure('itemcode', 'read')
    .input(
      z.object({
        page: z.number().int().positive().optional(),
        limit: z.number().int().positive().optional(),
        name: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) =>
      paged(
        ctx.prisma,
        'dealer',
        input,
        input.name ? { name: { contains: input.name, mode: 'insensitive' } } : {},
        { updatedAt: 'desc' },
      ),
    ),

  /** 同步门店（Store 中 externalId 非空的缓存行；本地人工门店走既有 storeRouter） */
  stores: permissionProcedure('itemcode', 'read')
    .input(
      z.object({
        page: z.number().int().positive().optional(),
        limit: z.number().int().positive().optional(),
        name: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) =>
      paged(
        ctx.prisma,
        'store',
        input,
        {
          externalId: { not: null },
          deletedAt: null,
          ...(input.name ? { name: { contains: input.name, mode: 'insensitive' } } : {}),
        },
        { updatedAt: 'desc' },
        { dealer: { select: { name: true } } },
      ),
    ),

  /** 美容师字典（只读缓存视图） */
  experts: permissionProcedure('itemcode', 'read')
    .input(
      z.object({
        page: z.number().int().positive().optional(),
        limit: z.number().int().positive().optional(),
        name: z.string().optional(),
        phone: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) =>
      paged(
        ctx.prisma,
        'storeStaff',
        input,
        {
          ...(input.name ? { name: { contains: input.name, mode: 'insensitive' } } : {}),
          ...(input.phone ? { phone: { contains: input.phone } } : {}),
        },
        { updatedAt: 'desc' },
        { store: { select: { name: true } } },
      ),
    ),

  /** 产品字典（只读缓存视图；类别/售价展示同步来的 price 与本方归类） */
  products: permissionProcedure('itemcode', 'read')
    .input(
      z.object({
        page: z.number().int().positive().optional(),
        limit: z.number().int().positive().optional(),
        name: z.string().optional(),
        catNumber: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const result = await paged(
        ctx.prisma,
        'itemcodeProduct',
        input,
        {
          ...(input.name ? { name: { contains: input.name, mode: 'insensitive' } } : {}),
          ...(input.catNumber ? { catNumber: { contains: input.catNumber } } : {}),
        },
        { updatedAt: 'desc' },
        { category: { select: { name: true } } },
      );
      // 弱关联（Product.itemcodeExternalId 无 Prisma relation）按页回查商城状态
      const externalIds = result.items.map((i: { externalId: number }) => i.externalId);
      const mallProducts = externalIds.length
        ? await ctx.prisma.product.findMany({
            where: { itemcodeExternalId: { in: externalIds } },
            select: {
              id: true,
              itemcodeExternalId: true,
              status: true,
              stock: true,
              priceFen: true,
              deletedAt: true,
            },
          })
        : [];
      const byExternalId = new Map(
        mallProducts.map((m: (typeof mallProducts)[number]) => [m.itemcodeExternalId, m]),
      );
      return {
        ...result,
        items: result.items.map((i: { externalId: number }) => ({
          ...i,
          mallProduct: byExternalId.get(i.externalId) ?? null,
        })),
      };
    }),

  /**
   * 引入商城：从产品字典生成商城商品草稿（DRAFT，不可直接售卖）。
   * 带出源端售价（price 分 → priceFen 分，单位一致直取）、名称、主图（外链原样放行）、品牌作分类；
   * 库存/图片留空，由运营在「产品管理」补全后手动上架。
   * 幂等：按 itemcodeExternalId upsert——重复引入刷新名称/主图/价格，不动上架状态与库存。
   */
  importToMall: permissionProcedure('itemcode', 'update')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const dict = await ctx.prisma.itemcodeProduct.findUnique({ where: { id: input.id } });
      if (!dict) throw new Error('产品字典记录不存在');
      if (!dict.isActive) throw new Error('源端产品已停用，无法引入');
      if (dict.price == null) throw new Error('源端无售价，请确认源端数据后重试');

      // 源端 price 已是分（中台 ×100 存储），商城 priceFen 同为分，直接取整落库
      const priceFen = Math.round(dict.price.toNumber());
      const data = {
        name: dict.name,
        coverImage: dict.mainImage,
        priceFen,
        category: dict.brandName ?? undefined,
      };

      const product = await ctx.prisma.product.upsert({
        where: { itemcodeExternalId: dict.externalId },
        create: {
          ...data,
          slug: `itemcode-${dict.externalId}`,
          status: 'DRAFT',
          stock: null,
          billingCycle: 'ONE_TIME',
        },
        // 幂等重引入：只刷受管字段，status/stock 等人工配置保持
        update: { ...data, deletedAt: null },
        select: { id: true, status: true },
      });
      return product;
    }),

  /** 产品归类/取消归类（商城自建字段，字典同步不覆盖；积分按 售价 × 类别倍率 或默认倍率） */
  setProductCategory: permissionProcedure('itemcode', 'update')
    .input(z.object({ id: z.string(), categoryId: z.string().nullable() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.prisma.itemcodeProduct.update({
        where: { id: input.id },
        data: { categoryId: input.categoryId },
      });
      return { id: input.id };
    }),

  /** 核销流水（A-P1 扫码领取的本地账：状态机 + 补发痕迹，运营/对账入口） */
  claims: permissionProcedure('itemcode', 'read')
    .input(
      z.object({
        page: z.number().int().positive().optional(),
        limit: z.number().int().positive().optional(),
        status: z.enum(['PENDING', 'POSTED', 'FAILED', 'REVOKED']).optional(),
        phone: z.string().optional(),
        code: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) =>
      paged(
        ctx.prisma,
        'itemcodeClaimLedger',
        input,
        {
          ...(input.status ? { status: input.status } : {}),
          ...(input.phone ? { phone: { contains: input.phone } } : {}),
          ...(input.code ? { code: { contains: input.code } } : {}),
        },
        { createdAt: 'desc' },
      ),
    ),

  /** 中台事件收件箱（claim.revoked 幂等接收记录；FAILED 行是对账差异线索） */
  inboxEvents: permissionProcedure('itemcode', 'read')
    .input(
      z.object({
        page: z.number().int().positive().optional(),
        limit: z.number().int().positive().optional(),
        status: z.enum(['RECEIVED', 'PROCESSED', 'FAILED']).optional(),
      }),
    )
    .query(async ({ ctx, input }) =>
      paged(ctx.prisma, 'itemcodeInboxEvent', input, input.status ? { status: input.status } : {}, {
        createdAt: 'desc',
      }),
    ),

  /** M3-R 入站事件死信视图（itemcode_events 只读；DEAD_LETTER/FAILED + 死因 + 实收载荷） */
  inboundEvents: permissionProcedure('itemcode', 'read')
    .input(
      z.object({
        page: z.number().int().positive().optional(),
        limit: z.number().int().positive().optional(),
        status: z.enum(['RECEIVED', 'PROCESSED', 'DEAD_LETTER', 'FAILED']).optional(),
        type: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) =>
      paged(
        ctx.prisma,
        'itemcodeEvent',
        input,
        {
          ...(input.status ? { status: input.status } : {}),
          ...(input.type ? { type: { contains: input.type } } : {}),
        },
        { createdAt: 'desc' },
      ),
    ),

  /** M3-R 死信/失败重放：重置 RECEIVED 后重走目录校验+规则（幂等，重放不能造重复任务） */
  replayInboundEvent: permissionProcedure('itemcode', 'update')
    .input(z.object({ eventId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      const result = await getItemcodeEventInboxService().replay(input.eventId);
      return {
        eventId: input.eventId,
        status: result.status,
        outcome: 'outcome' in result ? result.outcome : undefined,
      };
    }),

  /**
   * 凭据连通性自检（2026-12-11 生产加固）：对 mono 发一次最小幂等签名 GET
   * （dict.dealers pageSize=1，只读不写库），验证开关/凭据/URL/appId 一致性/scope，
   * 顺带报时钟偏移（>60s 附 warning——员工票 120 秒会在跨机验证时过期）。
   * 失败归一为结构化 error，不抛异常。
   */
  probe: permissionProcedure('itemcode', 'read').mutation(async () => {
    return getItemcodeClientService().probe();
  }),
});
