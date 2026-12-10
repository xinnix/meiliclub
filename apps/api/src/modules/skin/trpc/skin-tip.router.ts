import { z } from 'zod';
import { CreateSkinTipSchema, UpdateSkinTipSchema } from '@meiliclub/shared';
import { createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import { permissionProcedure } from '../../../trpc/trpc';
import { KfComplianceService } from '../../conversation/services/kf-compliance.service';
import { assertSkinTipCompliance } from '../skin-tip-compliance';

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
 * 护肤 tips 库（2026-12-10）：小程序首页「今日一句」兜底位运营配置。
 * - getMany 手写（搜索 content + 按 sort/createdAt 排序）；
 * - create/update 手写（服务端违禁词 + 医疗功效词校验必过，表单规则不承担合规）；
 * - getOne/delete/deleteMany 走工厂内置 + RBAC 权限映射。
 */
export const skinTipRouter = createCrudRouterWithCustom(
  'SkinTip',
  {
    create: CreateSkinTipSchema,
    update: UpdateSkinTipSchema,
  },
  (t) => ({
    getMany: permissionProcedure('skinTip', 'read')
      .input(listQuerySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;

        const where: any =
          input?.where && typeof input.where === 'object' ? { ...input.where } : {};
        const search =
          input?.search ??
          (typeof where.search === 'string' ? where.search : where.search?.contains);
        delete where.search;
        if (search) {
          where.content = { contains: search, mode: 'insensitive' };
        }

        const [items, total] = await Promise.all([
          ctx.prisma.skinTip.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: input?.orderBy || [{ sort: 'asc' }, { createdAt: 'desc' }],
          }),
          ctx.prisma.skinTip.count({ where }),
        ]);
        return {
          items,
          total,
          page,
          pageSize,
          totalPages: Math.ceil(total / pageSize),
        };
      }),

    create: permissionProcedure('skinTip', 'create')
      .input(z.object({ data: CreateSkinTipSchema }))
      .mutation(async ({ ctx, input }) => {
        assertSkinTipCompliance(ctx.app.get(KfComplianceService), input.data.content);
        return ctx.prisma.skinTip.create({
          data: {
            ...input.data,
            ...(ctx.user?.id ? { createdById: ctx.user.id } : {}),
          },
        });
      }),

    update: permissionProcedure('skinTip', 'update')
      .input(z.object({ id: z.string(), data: UpdateSkinTipSchema }))
      .mutation(async ({ ctx, input }) => {
        if (input.data.content !== undefined) {
          assertSkinTipCompliance(ctx.app.get(KfComplianceService), input.data.content);
        }
        return ctx.prisma.skinTip.update({
          where: { id: input.id },
          data: input.data,
        });
      }),
  }),
  {
    includeGetMany: false,
    includeCreate: false,
    includeUpdate: false,
    permissions: {
      getOne: { resource: 'skinTip', action: 'read' },
      delete: { resource: 'skinTip', action: 'delete' },
      deleteMany: { resource: 'skinTip', action: 'delete' },
    },
  },
);
