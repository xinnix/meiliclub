import { z } from 'zod';
import { createCrudRouter } from '../../../trpc/trpc.helper';

/** 倍率：0-100，四舍五入到 4 位小数（Prisma Decimal(10,4)） */
const multiplierSchema = z.number().min(0).max(100);

/** 倍率字段共享给 itemcode.router 的 setProductCategory 无关；仅本路由用 */
export const itemcodeCategoryRouter = createCrudRouter(
  'ItemcodeCategory',
  {
    create: z.object({
      name: z.string().min(1).max(50),
      buyMultiplier: multiplierSchema,
      saleMultiplier: multiplierSchema,
      isActive: z.boolean().optional(),
      remark: z.string().max(200).nullish(),
    }),
    update: z.object({
      name: z.string().min(1).max(50).optional(),
      buyMultiplier: multiplierSchema.optional(),
      saleMultiplier: multiplierSchema.optional(),
      isActive: z.boolean().optional(),
      remark: z.string().max(200).nullish(),
    }),
  },
  {
    permissions: {
      getMany: { resource: 'itemcode', action: 'read' },
      getOne: { resource: 'itemcode', action: 'read' },
      create: { resource: 'itemcode', action: 'update' },
      update: { resource: 'itemcode', action: 'update' },
      delete: { resource: 'itemcode', action: 'update' },
      deleteMany: { resource: 'itemcode', action: 'update' },
    },
    searchFields: ['name'],
    filterableFields: ['isActive'],
  },
);
