import { NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ArticleCommentListQuerySchema } from '@meiliclub/shared';
import type { ComplianceCheckResult } from '../../conversation/services/kf-compliance.service';
import { ArticleCommentsService } from './article-comments.service';
import { ArticleController } from '../rest/article.controller';

/**
 * M5-N2 顾客端资讯评论单测：公开列表不泄 HIDDEN、违禁词拒绝、先发后审落库、
 * 点赞幂等开关与 USER 身份键、顾客会话鉴权（未登录 401 由 JwtAuthGuard 承担——
 * controller 元数据断言 POST 端点确实挂了 guard）。
 */
describe('ArticleCommentsService 顾客端评论（M5-N2）', () => {
  function setup() {
    const prisma = {
      article: { findFirst: vi.fn(async () => null) },
      articleComment: {
        findMany: vi.fn(async () => []),
        count: vi.fn(async () => 0),
        findFirst: vi.fn(async () => null),
        create: vi.fn(async () => ({})),
        update: vi.fn(async () => ({ likesCount: 0 })),
      },
      articleCommentLike: {
        findUnique: vi.fn(async () => null),
        create: vi.fn(async () => ({})),
        delete: vi.fn(async () => ({})),
      },
      user: { findUnique: vi.fn(async () => ({ nickname: '小美', username: 'xiaomei' })) },
      $transaction: vi.fn(async (ops: any[]) => Promise.all(ops)),
    };
    const compliance = { checkWords: vi.fn((): ComplianceCheckResult => ({ ok: true })) };
    return {
      service: new ArticleCommentsService(prisma as any, compliance as any),
      prisma,
      compliance,
    };
  }

  describe('公开评论列表', () => {
    it('查询 where 锁 VISIBLE + 未删（HIDDEN/软删不泄）+ 文章顾客可见校验', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce({ id: 'a1' });
      await service.listComments('a1', ArticleCommentListQuerySchema.parse({}));
      expect(prisma.articleComment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ articleId: 'a1', status: 'VISIBLE', deletedAt: null }),
          orderBy: { createdAt: 'asc' },
        }),
      );
    });

    it('文章不可见（STAFF-only/下线/删除）→ 404 不出列表', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.listComments('a1', ArticleCommentListQuerySchema.parse({})),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.articleComment.findMany).not.toHaveBeenCalled();
    });

    it('分页：page=2/pageSize=10 → skip=10，返回分页壳', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce({ id: 'a1' });
      prisma.articleComment.count.mockResolvedValueOnce(11);
      const res = await service.listComments(
        'a1',
        ArticleCommentListQuerySchema.parse({ page: 2, pageSize: 10 }),
      );
      expect(prisma.articleComment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 10, take: 10 }),
      );
      expect(res).toMatchObject({ total: 11, page: 2, pageSize: 10 });
    });

    it('出参不含 authorId（公开语义只给昵称/角色/门店快照）', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce({ id: 'a1' });
      prisma.articleComment.findMany.mockResolvedValueOnce([
        {
          id: 'c1',
          authorType: 'USER',
          authorName: '小美',
          authorRole: null,
          storeName: null,
          content: '好',
          likesCount: 1,
          createdAt: new Date(),
        },
      ]);
      const res = await service.listComments('a1', ArticleCommentListQuerySchema.parse({}));
      expect(res.data[0]).not.toHaveProperty('authorId');
    });
  });

  describe('顾客留言（先发后审 + 违禁词）', () => {
    it('违禁词命中 422 且不落库', async () => {
      const { service, prisma, compliance } = setup();
      prisma.article.findFirst.mockResolvedValueOnce({ id: 'a1' });
      compliance.checkWords.mockReturnValueOnce({ ok: false, words: ['治愈'] });
      await expect(service.addComment('u1', 'a1', '用了就能治愈')).rejects.toThrow(
        UnprocessableEntityException,
      );
      expect(prisma.articleComment.create).not.toHaveBeenCalled();
    });

    it('通过：authorType=USER，authorName 取昵称快照，VISIBLE 即显', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce({ id: 'a1' });
      prisma.articleComment.create.mockResolvedValueOnce({
        id: 'c1',
        authorType: 'USER',
        authorName: '小美',
        authorRole: null,
        storeName: null,
        content: '好文',
        likesCount: 0,
        createdAt: new Date(),
      });
      await service.addComment('u1', 'a1', '好文');
      expect(prisma.articleComment.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          articleId: 'a1',
          authorType: 'USER',
          authorId: 'u1',
          authorName: '小美',
          content: '好文',
          status: 'VISIBLE',
        }),
        select: expect.anything(),
      });
    });

    it('无昵称顾客退用户名，再退「用户」', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValue({ id: 'a1' });
      prisma.articleComment.create.mockResolvedValue({
        id: 'c1',
        authorType: 'USER',
        authorName: 'x',
        authorRole: null,
        storeName: null,
        content: '好',
        likesCount: 0,
        createdAt: new Date(),
      });
      prisma.user.findUnique.mockResolvedValueOnce({ nickname: null, username: 'xiaomei' });
      await service.addComment('u1', 'a1', '好');
      expect(prisma.articleComment.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ authorName: 'xiaomei' }) }),
      );
      prisma.user.findUnique.mockResolvedValueOnce({ nickname: null, username: null });
      await service.addComment('u1', 'a1', '好');
      expect(prisma.articleComment.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ authorName: '用户' }) }),
      );
    });

    it('STAFF-only 文章顾客不可评（404 不落库）', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce(null);
      await expect(service.addComment('u1', 'a1', '好')).rejects.toThrow(NotFoundException);
      expect(prisma.articleComment.create).not.toHaveBeenCalled();
    });
  });

  describe('顾客点赞（幂等 + 身份隔离）', () => {
    it('未赞 → create（USER 身份键）+ increment，liked=true', async () => {
      const { service, prisma } = setup();
      prisma.articleComment.findFirst.mockResolvedValueOnce({ id: 'c1', likesCount: 1 });
      prisma.articleCommentLike.findUnique.mockResolvedValueOnce(null);
      prisma.articleComment.update.mockResolvedValueOnce({ likesCount: 2 });
      await expect(service.toggleCommentLike('u1', 'c1')).resolves.toEqual({
        liked: true,
        likesCount: 2,
      });
      expect(prisma.articleCommentLike.create).toHaveBeenCalledWith({
        data: { commentId: 'c1', identityType: 'USER', identityId: 'u1' },
      });
    });

    it('已赞再调 = 取消（delete + decrement），liked=false（幂等）', async () => {
      const { service, prisma } = setup();
      prisma.articleComment.findFirst.mockResolvedValue({ id: 'c1', likesCount: 2 });
      prisma.articleCommentLike.findUnique.mockResolvedValueOnce({ id: 'like1' });
      prisma.articleComment.update.mockResolvedValueOnce({ likesCount: 1 });
      await expect(service.toggleCommentLike('u1', 'c1')).resolves.toEqual({
        liked: false,
        likesCount: 1,
      });
      expect(prisma.articleCommentLike.delete).toHaveBeenCalledWith({ where: { id: 'like1' } });
    });

    it('并发双击撞唯一键：幂等返回当前计数', async () => {
      const { service, prisma } = setup();
      prisma.articleComment.findFirst.mockResolvedValueOnce({ id: 'c1', likesCount: 3 });
      prisma.articleCommentLike.findUnique.mockResolvedValueOnce(null);
      prisma.articleCommentLike.create.mockRejectedValueOnce(new Error('P2002 unique'));
      await expect(service.toggleCommentLike('u1', 'c1')).resolves.toEqual({
        liked: true,
        likesCount: 3,
      });
    });

    it('HIDDEN 评论/不存在的评论 404', async () => {
      const { service, prisma } = setup();
      prisma.articleComment.findFirst.mockResolvedValueOnce(null);
      await expect(service.toggleCommentLike('u1', 'c1')).rejects.toThrow(NotFoundException);
      expect(prisma.articleCommentLike.create).not.toHaveBeenCalled();
    });
  });

  describe('顾客会话鉴权（未登录 401）', () => {
    it('POST 评论/点赞挂 JwtAuthGuard；公开 GET 不挂（评论列表保持无鉴权语义）', () => {
      const addGuards =
        Reflect.getMetadata('__guards__', ArticleController.prototype.addComment) ?? [];
      const likeGuards =
        Reflect.getMetadata('__guards__', ArticleController.prototype.toggleLike) ?? [];
      const listGuards =
        Reflect.getMetadata('__guards__', ArticleController.prototype.comments) ?? [];
      expect(addGuards).toHaveLength(1);
      expect(likeGuards).toHaveLength(1);
      expect(listGuards).toHaveLength(0);
    });
  });
});
