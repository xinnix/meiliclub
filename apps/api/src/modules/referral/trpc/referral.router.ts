import { z } from 'zod';
import { router, permissionProcedure } from '../../../trpc/trpc';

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
 * 推荐裂变 admin 路由：归因关系只读审计（谁推荐了谁、状态、防刷拒绝原因）。
 * 权限点 referral:read（seed 出厂）；数据本身是运营审计面，不开放写路径。
 */
export const referralRouter = router({
  relation: router({
    getMany: permissionProcedure('referral', 'read')
      .input(listQuerySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;
        const where: any =
          input?.where && typeof input.where === 'object' ? { ...input.where } : {};
        const search = input?.search ?? where.search?.contains;
        delete where.search;
        if (search) {
          // 按双方昵称/手机号搜（OR 透传到关联用户表）
          where.OR = [
            {
              referrer: {
                OR: [{ nickname: { contains: search } }, { phone: { contains: search } }],
              },
            },
            {
              referee: {
                OR: [{ nickname: { contains: search } }, { phone: { contains: search } }],
              },
            },
          ];
        }
        const [items, total] = await Promise.all([
          ctx.prisma.referralRelation.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: input?.orderBy || { createdAt: 'desc' },
            include: {
              referrer: { select: { id: true, nickname: true, phone: true, referralCode: true } },
              referee: { select: { id: true, nickname: true, phone: true } },
            },
          }),
          ctx.prisma.referralRelation.count({ where }),
        ]);
        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),
  }),
});
