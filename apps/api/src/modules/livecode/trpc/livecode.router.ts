import { z } from 'zod';
import {
  CreateLiveCodeSchema,
  LiveCodeStatusSchema,
  SaveWelcomeMessageSchema,
  SaveWelcomeSceneTemplatesSchema,
  UpdateLiveCodeSchema,
  WelcomeCardConfigSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure } from '../../../trpc/trpc';
import { getLiveCodeService, getStoreLiveCodeBatchService } from '../../../trpc/trpc';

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
 * 企微「联系我」活码管理（F8 站外获客）
 * 手写 router：CRUD 需联动企微 API（凭证判断/回删/停用保护），工厂无法覆盖
 */
export const liveCodeRouter = router({
  getMany: permissionProcedure('livecode', 'read')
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
          { state: { contains: search, mode: 'insensitive' } },
        ];
      }

      const [items, total] = await Promise.all([
        ctx.prisma.liveCode.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || [{ createdAt: 'desc' }],
        }),
        ctx.prisma.liveCode.count({ where }),
      ]);
      const withCounts = await getLiveCodeService().attachAddCounts(items);
      return { items: withCounts, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  getOne: permissionProcedure('livecode', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      return ctx.prisma.liveCode.findUnique({ where: { id: input.id } });
    }),

  create: permissionProcedure('livecode', 'create')
    .input(z.object({ data: CreateLiveCodeSchema }))
    .mutation(async ({ ctx, input }) => {
      return getLiveCodeService().createWithWecom(input.data, ctx.user?.id);
    }),

  update: permissionProcedure('livecode', 'update')
    .input(z.object({ id: z.string(), data: UpdateLiveCodeSchema }))
    .mutation(async ({ ctx, input }) => {
      return getLiveCodeService().updateWithWecom(input.id, input.data, ctx.user?.id);
    }),

  delete: permissionProcedure('livecode', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ input }) => {
      return getLiveCodeService().removeWithWecom(input.id);
    }),

  deleteMany: permissionProcedure('livecode', 'delete')
    .input(z.object({ ids: z.array(z.string()) }))
    .mutation(async ({ input }) => {
      // 批量删除走尽力清理（与单删一致的企微侧回删）
      for (const id of input.ids) {
        await getLiveCodeService().removeWithWecom(id);
      }
      return { count: input.ids.length };
    }),

  /** 启停用：停用删企微侧配置（扫码无法添加）；启用重建（码面变化） */
  setStatus: permissionProcedure('livecode', 'update')
    .input(z.object({ id: z.string(), status: LiveCodeStatusSchema }))
    .mutation(async ({ ctx, input }) => {
      return getLiveCodeService().setStatus(input.id, input.status, ctx.user?.id);
    }),

  // ─── 全局默认欢迎语（直加/活码未覆盖时的卡型兜底；「加好友欢迎语」页读写）───

  getWelcomeDefault: permissionProcedure('livecode', 'read').query(() =>
    getLiveCodeService().getWelcomeDefault(),
  ),

  // ─── 加好友欢迎语固定文案（SystemSetting WELCOME_MESSAGE_TEXT；不调 LLM，留空用默认模板）───

  getWelcomeMessage: permissionProcedure('livecode', 'read').query(() =>
    getLiveCodeService().getWelcomeMessage(),
  ),

  saveWelcomeMessage: permissionProcedure('livecode', 'update')
    .input(SaveWelcomeMessageSchema)
    .mutation(async ({ input }) => {
      await getLiveCodeService().saveWelcomeMessage({ text: input.text ?? null });
      return { success: true as const };
    }),

  // ─── 场景欢迎语模板（SystemSetting WELCOME_SCENE_TEMPLATES：线上员工个人码 / 线下员工企微名片）───

  getWelcomeSceneTemplates: permissionProcedure('livecode', 'read').query(() =>
    getLiveCodeService().getWelcomeSceneTemplates(),
  ),

  saveWelcomeSceneTemplates: permissionProcedure('livecode', 'update')
    .input(SaveWelcomeSceneTemplatesSchema)
    .mutation(async ({ input }) => {
      await getLiveCodeService().saveWelcomeSceneTemplates({ templates: input.templates });
      return { success: true as const };
    }),

  saveWelcomeDefault: permissionProcedure('livecode', 'update')
    .input(
      z.object({
        card: WelcomeCardConfigSchema.nullable(),
        skinCoverUrl: z.string().max(2048).nullable(),
      }),
    )
    .mutation(async ({ input }) => {
      await getLiveCodeService().saveWelcomeDefault({
        card: input.card ?? null,
        skinCoverUrl: input.skinCoverUrl ?? null,
      });
      return { success: true as const };
    }),

  // ─── 门店活码批量生成绑定（区域码强化；一店一码多人接待）───

  /** 预检报表：待生成（含员工明细）/已绑定跳过/缺员工分桶 + 凭证状态 */
  batchPreflightForStores: permissionProcedure('livecode', 'read')
    .input(z.object({}).optional())
    .query(() => getStoreLiveCodeBatchService().preflight()),

  /** 执行批量生成绑定（幂等可重跑；分批限速，失败明细返回不中断整轮） */
  batchExecuteForStores: permissionProcedure('livecode', 'create')
    .input(z.object({}).optional())
    .mutation(({ ctx }) => getStoreLiveCodeBatchService().execute(ctx.user?.id)),
});
