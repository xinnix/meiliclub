import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { Prisma } from '@meiliclub/database';
import {
  CreateCouponTemplateSchema,
  UpdateCouponTemplateSchema,
  CouponStatusSchema,
  CouponGrantBatchInputSchema,
  type CouponGrantClaimStatus,
} from '@meiliclub/shared';
import { router, permissionProcedure, getCouponGrantService } from '../../../trpc/trpc';
import { NotFoundBusinessException, ErrorCodes } from '../../../core/exceptions';
import { DISPLAY_ONLY_REJECT_MESSAGE } from '../../product/services/display-only.util';

/** 券模板绑定商品/适用范围前校验：门店产品仅展示分类与商品不可绑定券模板 */
async function assertTemplateScopeBindable(
  prisma: {
    product: {
      findFirst: (args: any) => Promise<any>;
      findMany: (args: any) => Promise<any[]>;
    };
    productCategory: {
      findMany: (args: any) => Promise<any[]>;
    };
  },
  data: {
    productId?: string | null;
    kind?: string;
    applyScopeType?: string;
    applyScopeIds?: string[] | null;
  },
) {
  if (data.productId) {
    const product = await prisma.product.findFirst({
      where: { id: data.productId, deletedAt: null },
      select: { categoryRef: { select: { displayOnly: true } } },
    });
    if (product?.categoryRef?.displayOnly) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `${DISPLAY_ONLY_REJECT_MESSAGE}（不可绑定优惠券）`,
      });
    }
  }

  const scopeIds = Array.isArray(data.applyScopeIds) ? data.applyScopeIds : [];
  if (scopeIds.length === 0) return;

  if (data.applyScopeType === 'CATEGORY') {
    const categories = await prisma.productCategory.findMany({
      where: { id: { in: scopeIds }, deletedAt: null },
      select: { id: true, name: true, displayOnly: true },
    });
    const hit = categories.find((c) => c.displayOnly === true);
    if (hit) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `${DISPLAY_ONLY_REJECT_MESSAGE}（分类「${hit.name}」不可配置商城抵扣券）`,
      });
    }
  } else if (data.applyScopeType === 'PRODUCT') {
    const products = await prisma.product.findMany({
      where: { id: { in: scopeIds }, deletedAt: null },
      select: { id: true, name: true, categoryRef: { select: { displayOnly: true } } },
    });
    const hit = products.find((p) => p.categoryRef?.displayOnly === true);
    if (hit) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `${DISPLAY_ONLY_REJECT_MESSAGE}（商品「${hit.name}」不可配置商城抵扣券）`,
      });
    }
  }
}

/** Json? 列不接受字面量 null，需显式 JsonNull（storeScopeIds / applyScopeIds 共用） */
function normalizeScopeIds<
  T extends { storeScopeIds?: string[] | null; applyScopeIds?: string[] | null },
>(data: T) {
  const { storeScopeIds, applyScopeIds, ...rest } = data;
  const out: Record<string, unknown> = { ...rest };
  if (storeScopeIds !== undefined) {
    out.storeScopeIds = storeScopeIds === null ? Prisma.JsonNull : storeScopeIds;
  }
  if (applyScopeIds !== undefined) {
    out.applyScopeIds = applyScopeIds === null ? Prisma.JsonNull : applyScopeIds;
  }
  return out;
}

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

export const couponRouter = router({
  /** 券模板管理 */
  template: router({
    getMany: permissionProcedure('coupon', 'read')
      .input(listQuerySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;
        const where: any =
          input?.where && typeof input.where === 'object' ? { ...input.where } : {};
        where.deletedAt = null;
        const search = input?.search ?? where.search?.contains;
        delete where.search;
        if (search) {
          where.name = { contains: search, mode: 'insensitive' };
        }
        const [items, total] = await Promise.all([
          ctx.prisma.couponTemplate.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: input?.orderBy || [{ sort: 'asc' }, { updatedAt: 'desc' }],
            include: {
              product: { select: { id: true, name: true, priceFen: true, coverImage: true } },
              serviceItem: { select: { id: true, name: true } },
              _count: { select: { coupons: true } },
            },
          }),
          ctx.prisma.couponTemplate.count({ where }),
        ]);
        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),

    getOne: permissionProcedure('coupon', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const template = await ctx.prisma.couponTemplate.findUnique({
          where: { id: input.id },
          include: {
            product: { select: { id: true, name: true, priceFen: true } },
            serviceItem: { select: { id: true, name: true } },
          },
        });
        if (!template || template.deletedAt)
          throw new NotFoundBusinessException('CouponTemplate', input.id, ErrorCodes.NOT_FOUND);
        return template;
      }),

    create: permissionProcedure('coupon', 'create')
      .input(z.object({ data: CreateCouponTemplateSchema }))
      .mutation(async ({ ctx, input }) => {
        await assertTemplateScopeBindable(ctx.prisma, input.data);
        return ctx.prisma.couponTemplate.create({
          data: {
            ...normalizeScopeIds(input.data),
            createdById: ctx.user?.id,
            updatedById: ctx.user?.id,
          } as Prisma.CouponTemplateUncheckedCreateInput,
        });
      }),

    update: permissionProcedure('coupon', 'update')
      .input(z.object({ id: z.string(), data: UpdateCouponTemplateSchema }))
      .mutation(async ({ ctx, input }) => {
        await assertTemplateScopeBindable(ctx.prisma, input.data);
        return ctx.prisma.couponTemplate.update({
          where: { id: input.id },
          data: {
            ...normalizeScopeIds(input.data),
            updatedById: ctx.user?.id,
          } as Prisma.CouponTemplateUncheckedUpdateInput,
        });
      }),

    delete: permissionProcedure('coupon', 'delete')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.couponTemplate.update({
          where: { id: input.id },
          data: { deletedAt: new Date() },
        });
      }),

    deleteMany: permissionProcedure('coupon', 'delete')
      .input(z.object({ ids: z.array(z.string()) }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.couponTemplate.updateMany({
          where: { id: { in: input.ids } },
          data: { deletedAt: new Date() },
        });
      }),
  }),

  /** 发放记录（只读审计；item 35 起带发放单领取/触达列） */
  issued: router({
    getMany: permissionProcedure('coupon', 'read')
      .input(listQuerySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;
        const where: any =
          input?.where && typeof input.where === 'object' ? { ...input.where } : {};
        if (where.status) {
          const parsed = CouponStatusSchema.safeParse(where.status);
          if (parsed.success) where.status = parsed.data;
        }
        const [rows, total] = await Promise.all([
          ctx.prisma.coupon.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: { createdAt: 'desc' },
            include: {
              template: { select: { id: true, name: true } },
              contact: {
                select: { id: true, nickname: true, avatarUrl: true, externalUserId: true },
              },
              claimedUser: { select: { id: true, username: true } },
              order: { select: { id: true, orderNo: true, status: true } },
              grant: { select: { touchStatus: true } },
            },
          }),
          ctx.prisma.coupon.count({ where }),
        ]);
        const now = Date.now();
        const items = rows.map((row) => {
          // 领取状态派生（C3 列契约）：发放单 CLAIMED 或已兑换=已领取；未领且过期为已过期；
          // 存量无发放单的在账券无领取语义 → null（前端显示 -）
          let claimStatus: CouponGrantClaimStatus | null = null;
          if (row.grant?.touchStatus === 'CLAIMED' || row.status === 'REDEEMED') {
            claimStatus = 'CLAIMED';
          } else if (row.status === 'EXPIRED' || row.expireAt.getTime() <= now) {
            claimStatus = 'EXPIRED';
          } else if (row.grant) {
            claimStatus = 'PENDING';
          }
          return {
            ...row,
            claimStatus,
            claimedUserName: row.claimedUser?.username ?? null,
            touchStatus: row.grant?.touchStatus ?? null,
          };
        });
        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),
  }),

  /** admin 定向批量发券（ADMIN_BATCH 通道，二期 item 43）：模板不可用整批拒绝，单用户失败逐人跳过 */
  grantBatch: permissionProcedure('coupon', 'create')
    .input(CouponGrantBatchInputSchema)
    .mutation(async ({ ctx, input }) => {
      return getCouponGrantService().grantToUsers(
        input.templateId,
        input.userIds,
        ctx.user?.id ?? '',
      );
    }),
});
