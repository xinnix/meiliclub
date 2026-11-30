import { z } from 'zod';
import { CreateArticleSchema, UpdateArticleSchema } from '@meiliclub/shared';
import { createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import { permissionProcedure } from '../../../trpc/trpc';
import { NotFoundBusinessException } from '../../../core/exceptions';

const articleGetManySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    search: z.string().optional(),
    where: z.any().optional(),
    orderBy: z.any().optional(),
  })
  .optional();

export const articleRouter = createCrudRouterWithCustom(
  'Article',
  {
    create: CreateArticleSchema,
    update: UpdateArticleSchema,
  },
  () => ({
    getMany: permissionProcedure('article', 'read')
      .input(articleGetManySchema)
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;
        const skip = (page - 1) * pageSize;

        const where: any =
          input?.where && typeof input.where === 'object' ? { ...input.where } : {};
        where.deletedAt = null;

        let searchTerm = input?.search;
        const whereSearch = where.search;
        if (!searchTerm && whereSearch) {
          if (typeof whereSearch === 'string') {
            searchTerm = whereSearch;
          } else if (typeof whereSearch?.contains === 'string') {
            searchTerm = whereSearch.contains;
          }
        }
        delete where.search;

        if (searchTerm) {
          where.OR = [
            { title: { contains: searchTerm, mode: 'insensitive' } },
            { category: { contains: searchTerm, mode: 'insensitive' } },
          ];
        }

        const [items, total] = await Promise.all([
          ctx.prisma.article.findMany({
            where,
            skip,
            take: pageSize,
            orderBy: input?.orderBy || [
              { isPinned: 'desc' },
              { sort: 'asc' },
              { createdAt: 'desc' },
            ],
          }),
          ctx.prisma.article.count({ where }),
        ]);

        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),

    getOne: permissionProcedure('article', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const article = await ctx.prisma.article.findUnique({
          where: { id: input.id, deletedAt: null },
        });
        if (!article) throw new NotFoundBusinessException('Article', input.id);
        return article;
      }),

    create: permissionProcedure('article', 'create')
      .input(
        z.object({
          data: CreateArticleSchema,
          include: z.any().optional(),
          select: z.any().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const { data } = input;
        return ctx.prisma.article.create({
          data: {
            ...data,
            // 直接以 PUBLISHED 状态创建时补首次发布时间
            publishedAt: data.status === 'PUBLISHED' ? new Date() : null,
            createdById: ctx.user?.id,
            updatedById: ctx.user?.id,
          },
          include: input.include,
          select: input.select,
        });
      }),

    update: permissionProcedure('article', 'update')
      .input(
        z.object({
          id: z.string(),
          data: UpdateArticleSchema,
          include: z.any().optional(),
          select: z.any().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const { id, data } = input;
        const existing = await ctx.prisma.article.findUnique({ where: { id } });
        if (!existing) throw new NotFoundBusinessException('Article', id);

        // publishedAt 状态机：仅在首次发布时补时间戳，编辑不刷新
        const shouldSetPublishedAt =
          data.status === 'PUBLISHED' && existing.status !== 'PUBLISHED' && !existing.publishedAt;

        return ctx.prisma.article.update({
          where: { id },
          data: {
            ...data,
            ...(shouldSetPublishedAt ? { publishedAt: new Date() } : {}),
            updatedById: ctx.user?.id,
          },
          include: input.include,
          select: input.select,
        });
      }),

    delete: permissionProcedure('article', 'delete')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.article.update({
          where: { id: input.id },
          data: { deletedAt: new Date() },
        });
      }),

    deleteMany: permissionProcedure('article', 'delete')
      .input(z.object({ ids: z.array(z.string()) }))
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.article.updateMany({
          where: { id: { in: input.ids } },
          data: { deletedAt: new Date() },
        });
      }),
  }),
  {
    includeGetMany: false,
    includeGetOne: false,
    includeCreate: false,
    includeUpdate: false,
    includeDelete: false,
    includeDeleteMany: false,
  },
);
