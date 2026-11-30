import { z } from 'zod';
import { CampaignContentSchema } from '@meiliclub/shared';
import { permissionProcedure, router } from '../../../trpc/trpc';
import { BusinessException, NotFoundBusinessException } from '../../../core/exceptions';
import { CampaignService } from '../services/campaign.service';

/** 群发可编辑状态（DISPATCHING 起内容已送入企微任务，冻结）；SCHEDULED 仅元信息可改 */
const EDITABLE_STATUSES = ['DRAFT', 'FAILED', 'CANCELLED', 'SCHEDULED'] as const;

/**
 * 计划性群发（PRD F11）：Segment 分群 → 预检 → 排期/立即下发 → 企微群发任务。
 * 红线口径：任务创建 ≠ 消息发送，触达恒定需成员企微客户端确认。
 */
export const campaignRouter = router({
  getMany: permissionProcedure('campaign', 'read')
    .input(
      z
        .object({
          page: z.number().int().min(1).optional(),
          limit: z.number().int().min(1).max(100).optional(),
          pageSize: z.number().int().min(1).max(100).optional(),
          search: z.string().optional(),
          where: z.any().optional(),
          orderBy: z.any().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const limit = input?.limit ?? input?.pageSize ?? 20;
      const rawWhere =
        input?.where && typeof input.where === 'object'
          ? (input.where as Record<string, unknown>)
          : {};
      // 软删过滤恒注入；deletedAt 由服务端独占（调用方传值忽略）
      const where = {
        ...rawWhere,
        deletedAt: null,
        ...(input?.search ? { name: { contains: input.search } } : {}),
      };
      const orderBy =
        input?.orderBy && typeof input.orderBy === 'object' ? input.orderBy : { updatedAt: 'desc' };
      const [items, total] = await Promise.all([
        ctx.prisma.campaign.findMany({
          where,
          orderBy,
          skip: (page - 1) * limit,
          take: limit,
          include: { segment: { select: { id: true, name: true, lastMemberCount: true } } },
        }),
        ctx.prisma.campaign.count({ where }),
      ]);
      return { items, total, page, pageSize: limit, totalPages: Math.ceil(total / limit) };
    }),

  getOne: permissionProcedure('campaign', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const campaign = await ctx.prisma.campaign.findFirst({
        where: { id: input.id, deletedAt: null },
        include: {
          segment: { select: { id: true, name: true, naturalQuery: true, filterSpec: true } },
        },
      });
      if (!campaign) throw new NotFoundBusinessException('Campaign', input.id);
      return campaign;
    }),

  create: permissionProcedure('campaign', 'create')
    .input(
      z.object({
        name: z.string().trim().min(1).max(50),
        segmentId: z.string(),
        content: CampaignContentSchema,
        scheduledAt: z.coerce.date().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const segment = await ctx.prisma.customerSegment.findFirst({
        where: { id: input.segmentId, deletedAt: null },
      });
      if (!segment) throw new NotFoundBusinessException('CustomerSegment', input.segmentId);
      return ctx.prisma.campaign.create({
        data: {
          name: input.name,
          segmentId: input.segmentId,
          msgType: input.content.msgType,
          content: input.content,
          scheduledAt: input.scheduledAt,
          // 带排期时间创建 = 直接排期（少一步）；否则停在草稿
          status: input.scheduledAt ? 'SCHEDULED' : 'DRAFT',
          createdById: ctx.user?.id,
          updatedById: ctx.user?.id,
        },
      });
    }),

  update: permissionProcedure('campaign', 'update')
    .input(
      z.object({
        id: z.string(),
        name: z.string().trim().min(1).max(50).optional(),
        content: CampaignContentSchema.optional(),
        scheduledAt: z.coerce.date().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;
      const existing = await ctx.prisma.campaign.findFirst({ where: { id, deletedAt: null } });
      if (!existing) throw new NotFoundBusinessException('Campaign', id);
      // 状态机约束：DISPATCHING 起冻结；SCHEDULED 只能改元信息不能改内容
      if (!EDITABLE_STATUSES.includes(existing.status as any)) {
        throw new BusinessException({
          message: `当前状态 ${existing.status} 不可编辑（任务已创建后冻结）`,
          errorCode: 'CAMPAIGN_FROZEN',
        });
      }
      if (existing.status === 'SCHEDULED' && data.content) {
        throw new BusinessException({
          message: '已排期的群发不可修改内容，请先取消排期',
          errorCode: 'CAMPAIGN_SCHEDULED_CONTENT_LOCKED',
        });
      }
      return ctx.prisma.campaign.update({
        where: { id },
        data: {
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.content !== undefined
            ? { content: data.content, msgType: data.content.msgType }
            : {}),
          ...(data.scheduledAt !== undefined ? { scheduledAt: data.scheduledAt } : {}),
          updatedById: ctx.user?.id,
        },
      });
    }),

  /** 软删（DISPATCHED/COMPLETED 历史记录仅隐藏不物理删） */
  delete: permissionProcedure('campaign', 'delete')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.prisma.campaign.findFirst({
        where: { id: input.id, deletedAt: null },
      });
      if (!existing) throw new NotFoundBusinessException('Campaign', input.id);
      await ctx.prisma.campaign.update({
        where: { id: input.id },
        data: { deletedAt: new Date() },
      });
      return { ok: true };
    }),

  /** 预检（不落库）：人数/可达/频控跳过估算/预计送入人数 + warnings */
  precheck: permissionProcedure('campaign', 'read')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.app.get(CampaignService).precheck(input.id);
    }),

  /** 排期：DRAFT/FAILED/CANCELLED → SCHEDULED（到点 cron 创建企微群发任务） */
  schedule: permissionProcedure('campaign', 'update')
    .input(z.object({ id: z.string(), scheduledAt: z.coerce.date() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.app.get(CampaignService).schedule(input.id, input.scheduledAt);
      return { ok: true };
    }),

  /** 立即下发：创建企微群发任务（成员企微客户端确认后才发送） */
  dispatchNow: permissionProcedure('campaign', 'update')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.app.get(CampaignService).dispatchNow(input.id);
      return { ok: true };
    }),

  /** 手动回执同步（cron 外补偿入口；sender 全终态才落 COMPLETED） */
  syncStatus: permissionProcedure('campaign', 'update')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.app.get(CampaignService).syncStatus(input.id);
      return { ok: true };
    }),

  /** 取消排期：仅 SCHEDULED 可取消 */
  cancel: permissionProcedure('campaign', 'update')
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.app.get(CampaignService).cancel(input.id);
      return { ok: true };
    }),
});
