import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import {
  MASTER_DATA_DOMAINS,
  MASTER_DATA_MODES,
  MASTER_DATA_OVERRIDES,
  type MasterDataDomain,
} from '@meiliclub/shared';
import {
  router,
  protectedProcedure,
  permissionProcedure,
  getMasterDataGuardService,
  getSettingsService,
  getEventService,
} from '../../trpc/trpc';
import { MasterDataService, type MasterDataActor } from './masterdata.service';

const toActor = (user: any): MasterDataActor | null => user ?? null;

function getService(prisma: any): MasterDataService {
  return new MasterDataService(prisma, getSettingsService(), getEventService());
}

/** readiness 供 Itemcode 同步状态页与主数据托管页共用：itemcode:read 或 setting:masterdata:read 任一即可 */
const readinessProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  const perms: string[] = ctx.user?.permissions || [];
  const isSuper = ctx.user?.roles?.some((r: any) => r?.slug === 'super_admin') ?? false;
  if (!isSuper && !perms.includes('itemcode:read') && !perms.includes('setting:masterdata:read')) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Missing permission: itemcode:read 或 setting:masterdata:read',
    });
  }
  return next();
});

/** 主数据托管模式：只读查询、切换预检 diff、超管切换（软门禁 + 审计）、同步就绪度 */
export const masterdataRouter = router({
  /** 当前模式（前端按域禁用按钮/字段用；与后端 guard 同口径、即时生效） */
  mode: protectedProcedure.query(() => getMasterDataGuardService().getAllModes()),

  /** 当前总模式 + 各域解析后模式 + 当前用户是否超管/可切换 */
  status: protectedProcedure.query(({ ctx }) => getService(ctx.prisma).status(toActor(ctx.user))),

  /** 切换前只读预检 diff（三类清单：可自动纳管 / 仅本地行 / 冲突人工清单；计数全量、明细截断） */
  previewSwitch: permissionProcedure('setting:masterdata', 'read')
    .input(
      z.object({
        target: z.enum(MASTER_DATA_MODES),
        domain: z.enum(MASTER_DATA_DOMAINS).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      }),
    )
    .query(({ ctx, input }) =>
      getService(ctx.prisma).previewSwitch(input.target, {
        domain: input.domain as MasterDataDomain | undefined,
        limit: input.limit,
      }),
    ),

  /**
   * 切换主数据托管模式（仅 super_admin，服务层显式断言）：
   * - MONO：结构性阻断直接拒绝；软阻断未 confirm=true 拒绝；通过后写 SystemSetting + 审计事件；
   * - LOCAL：直接允许（不动数据、不回滚），返回同步管道覆盖警告。
   */
  switchMode: permissionProcedure('setting:masterdata', 'update')
    .input(
      z.object({
        target: z.enum(MASTER_DATA_MODES),
        confirm: z.boolean().optional(),
        overrides: z
          .partialRecord(z.enum(MASTER_DATA_DOMAINS), z.enum(MASTER_DATA_OVERRIDES))
          .optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      getService(ctx.prisma).switchMode(toActor(ctx.user), {
        target: input.target,
        confirm: input.confirm,
        overrides: input.overrides as
          | Partial<Record<MasterDataDomain, (typeof MASTER_DATA_OVERRIDES)[number]>>
          | undefined,
      }),
    ),

  /** 同步就绪度（ready / partial / stale / blocked + checks + blockers + 建议操作） */
  readiness: readinessProcedure.query(({ ctx }) => getService(ctx.prisma).readiness()),
});
