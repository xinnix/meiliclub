import { permissionProcedure, router } from '../../../trpc/trpc';
import { ListEventsSchema } from '@meiliclub/shared';

/**
 * 统一事件流只读查询（管理端）。events 为只追加事实流，无 update/delete 语义。
 * 用途：调试验证 + 后续画像/记忆视图的底层数据源；Admin UI 时间线属后续迭代。
 */
export const eventRouter = router({
  list: permissionProcedure('event', 'read')
    .input(ListEventsSchema.optional())
    .query(async ({ ctx, input }) => {
      const where: Record<string, unknown> = {};
      if (input?.contactId) where.contactId = input.contactId;
      if (input?.userId) where.userId = input.userId;
      if (input?.externalUserId) where.externalUserId = input.externalUserId;
      if (input?.type) where.type = input.type;
      if (input?.category) where.category = input.category;
      if (input?.since || input?.until) {
        where.occurredAt = {
          ...(input?.since ? { gte: input.since } : {}),
          ...(input?.until ? { lte: input.until } : {}),
        };
      }

      const limit = input?.limit ?? 50;
      const items = await ctx.prisma.event.findMany({
        where,
        take: limit + 1,
        ...(input?.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      });
      const hasMore = items.length > limit;
      const page = hasMore ? items.slice(0, limit) : items;
      return {
        items: page,
        nextCursor: hasMore ? page[page.length - 1]?.id : null,
      };
    }),
});
