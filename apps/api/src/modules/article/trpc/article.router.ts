import { z } from 'zod';
import { CreateArticleSchema, UpdateArticleSchema } from '@meiliclub/shared';
import { createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import { permissionProcedure } from '../../../trpc/trpc';
import { NotFoundBusinessException } from '../../../core/exceptions';
import {
  listStaffArticleReads,
  listStaffContentReceipts,
  staffArticleReadsQuerySchema,
  staffContentReceiptsQuerySchema,
} from './staff-article-receipts.queries';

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
        const createData = {
          ...data,
          // 直接以 PUBLISHED 状态创建时补首次发布时间
          publishedAt: data.status === 'PUBLISHED' ? new Date() : null,
          createdById: ctx.user?.id,
          updatedById: ctx.user?.id,
        };
        // 首页弹窗全站唯一：新弹窗开启前先把其它文章的 isPopup 清零（同一事务）
        if (data.isPopup === true) {
          return ctx.prisma.$transaction(async (tx: any) => {
            await tx.article.updateMany({
              where: { isPopup: true },
              data: { isPopup: false },
            });
            return tx.article.create({
              data: createData,
              include: input.include,
              select: input.select,
            });
          });
        }
        return ctx.prisma.article.create({
          data: createData,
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
        const updateData = {
          ...data,
          ...(shouldSetPublishedAt ? { publishedAt: new Date() } : {}),
          updatedById: ctx.user?.id,
        };

        // 首页弹窗全站唯一：本篇打开弹窗时，同一事务内把其它文章清零；关闭时不动别人
        if (data.isPopup === true) {
          return ctx.prisma.$transaction(async (tx: any) => {
            await tx.article.updateMany({
              where: { isPopup: true, id: { not: id } },
              data: { isPopup: false },
            });
            return tx.article.update({
              where: { id },
              data: updateData,
              include: input.include,
              select: input.select,
            });
          });
        }

        return ctx.prisma.article.update({
          where: { id },
          data: updateData,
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

    // ============================================
    // 评论管理（M5-N2，方案 §五 5.3）：筛选/隐藏恢复/官方回复
    // ============================================

    comments: permissionProcedure('article', 'read')
      .input(
        z
          .object({
            page: z.number().int().positive().optional(),
            pageSize: z.number().int().positive().optional(),
            articleId: z.string().optional(),
            authorType: z.enum(['USER', 'STAFF', 'ADMIN_OFFICIAL']).optional(),
            status: z.enum(['VISIBLE', 'HIDDEN']).optional(),
            search: z.string().optional(),
          })
          .optional(),
      )
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.pageSize ?? 20;
        const where: any = { deletedAt: null };
        if (input?.articleId) where.articleId = input.articleId;
        if (input?.authorType) where.authorType = input.authorType;
        if (input?.status) where.status = input.status;
        if (input?.search) {
          where.OR = [
            { content: { contains: input.search, mode: 'insensitive' } },
            { authorName: { contains: input.search, mode: 'insensitive' } },
          ];
        }

        const [items, total] = await Promise.all([
          ctx.prisma.articleComment.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: { createdAt: 'desc' },
            include: { article: { select: { id: true, title: true } } },
          }),
          ctx.prisma.articleComment.count({ where }),
        ]);
        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
      }),

    setCommentStatus: permissionProcedure('article', 'update')
      .input(
        z.object({
          id: z.string(),
          status: z.enum(['VISIBLE', 'HIDDEN']),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const comment = await ctx.prisma.articleComment.findFirst({
          where: { id: input.id, deletedAt: null },
          select: { id: true },
        });
        if (!comment) throw new NotFoundBusinessException('ArticleComment', input.id);
        return ctx.prisma.articleComment.update({
          where: { id: input.id },
          data: { status: input.status },
        });
      }),

    officialReply: permissionProcedure('article', 'update')
      .input(
        z.object({
          articleId: z.string(),
          content: z.string().trim().min(1, '回复内容不能为空').max(500, '回复最多500个字符'),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const article = await ctx.prisma.article.findFirst({
          where: { id: input.articleId, deletedAt: null },
          select: { id: true },
        });
        if (!article) throw new NotFoundBusinessException('Article', input.articleId);
        return ctx.prisma.articleComment.create({
          data: {
            articleId: input.articleId,
            authorType: 'ADMIN_OFFICIAL',
            authorId: ctx.user?.id ?? '',
            authorName: '罗丽芬总部',
            content: input.content,
            status: 'VISIBLE',
          },
        });
      }),

    // ============================================
    // 员工资讯阅读与内容回执（Phase 3 盲区 3，只读，复用 article:read）
    // ============================================

    staffReads: permissionProcedure('article', 'read')
      .input(staffArticleReadsQuerySchema)
      .query(({ ctx, input }) => listStaffArticleReads(ctx.prisma, input)),

    staffContentReceipts: permissionProcedure('article', 'read')
      .input(staffContentReceiptsQuerySchema)
      .query(({ ctx, input }) => listStaffContentReceipts(ctx.prisma, input)),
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
