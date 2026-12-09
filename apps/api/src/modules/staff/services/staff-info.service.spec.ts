import { NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { StaffInfoListQuerySchema } from '@meiliclub/shared';
import type { ComplianceCheckResult } from '../../conversation/services/kf-compliance.service';
import { StaffInfoService } from './staff-info.service';
import type { StaffIdentity } from '../staff.tokens';

/**
 * M5-N1 员工端资讯面单测（受众矩阵/已读幂等/未读计数/置顶排序）+ M5-N2 互动面
 * （评论填充/违禁词/点赞幂等与身份隔离/总结缓存）。Prisma 按 staff 模块既有 spec 范式 mock。
 */
function articleRow(partial: Record<string, unknown> = {}) {
  return {
    id: 'a1',
    title: '标题',
    summary: '摘要',
    coverImage: null,
    category: null,
    isPinned: false,
    viewCount: 0,
    publishedAt: null,
    aiSummary: null,
    ...partial,
  };
}

const STAFF: StaffIdentity = {
  accountId: 'acc1',
  staffExtId: 11,
  scope: 'STORE',
  dealerId: 3,
  name: '张小丽',
  identities: [],
};

describe('StaffInfoService 员工端资讯面（M5-N1/N2）', () => {
  function setup() {
    const prisma = {
      article: {
        findMany: vi.fn(async () => []),
        count: vi.fn(async () => 0),
        findFirst: vi.fn(async () => null),
        findUnique: vi.fn(async () => null),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      staffArticleRead: {
        findMany: vi.fn(async () => []),
        findUnique: vi.fn(async () => null),
        upsert: vi.fn(async () => ({})),
        createMany: vi.fn(async () => ({ count: 0 })),
      },
      articleComment: {
        findMany: vi.fn(async () => []),
        findFirst: vi.fn(async () => null),
        create: vi.fn(async () => ({})),
        update: vi.fn(async () => ({ likesCount: 0 })),
        groupBy: vi.fn(async () => []),
      },
      articleCommentLike: {
        findMany: vi.fn(async () => []),
        findUnique: vi.fn(async () => null),
        create: vi.fn(async () => ({})),
        delete: vi.fn(async () => ({})),
      },
      staffAccount: {
        findUnique: vi.fn(async () => ({ name: '张小丽', roles: ['店长'], dealerName: '滨江店' })),
      },
      $transaction: vi.fn(async (ops: any[]) => {
        return Promise.all(ops);
      }),
    };
    const compliance = { checkWords: vi.fn((): ComplianceCheckResult => ({ ok: true })) };
    const summary = {
      generate: vi.fn(async () => ({
        points: ['一', '二', '三'],
        takeaway: '收',
        generatedAt: 't',
      })),
    };
    return {
      service: new StaffInfoService(prisma as any, compliance as any, summary as any),
      prisma,
      compliance,
      summary,
    };
  }

  describe('受众过滤与排序（M5-N1）', () => {
    it('列表只出 STAFF/BOTH + PUBLISHED，排序置顶优先→sort→发布时间倒序', async () => {
      const { service, prisma } = setup();
      await service.list('acc1', StaffInfoListQuerySchema.parse({}));
      expect(prisma.article.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'PUBLISHED',
            deletedAt: null,
            audience: { in: ['STAFF', 'BOTH'] },
          }),
          orderBy: [{ isPinned: 'desc' }, { sort: 'asc' }, { publishedAt: 'desc' }],
          skip: 0,
          take: 20,
        }),
      );
    });

    it('CUSTOMER-only 文章不在员工可见 where 内（员工受众矩阵另一半）', async () => {
      const { service, prisma } = setup();
      await service.list('acc1', StaffInfoListQuerySchema.parse({}));
      const where = (prisma.article.findMany as ReturnType<typeof vi.fn>).mock.calls[0][0].where;
      expect(where.audience.in).toEqual(['STAFF', 'BOTH']);
      expect(where.audience.in).not.toContain('CUSTOMER');
    });

    it('category 筛选进 where；未传不带 category 条件', async () => {
      const { service, prisma } = setup();
      await service.list('acc1', StaffInfoListQuerySchema.parse({ category: '销售技巧' }));
      const where = (prisma.article.findMany as ReturnType<typeof vi.fn>).mock.calls[0][0].where;
      expect(where.category).toBe('销售技巧');

      await service.list('acc1', StaffInfoListQuerySchema.parse({}));
      const where2 = (prisma.article.findMany as ReturnType<typeof vi.fn>).mock.calls[1][0].where;
      expect(where2.category).toBeUndefined();
    });

    it('分页：page=2/pageSize=10 → skip=10', async () => {
      const { service, prisma } = setup();
      await service.list('acc1', StaffInfoListQuerySchema.parse({ page: 2, pageSize: 10 }));
      expect(prisma.article.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 10, take: 10 }),
      );
    });
  });

  describe('列表行视图', () => {
    it('aiOneLine 优先 aiSummary.points[0]，无总结退 summary；commentsCount 取真实 VISIBLE 计数', async () => {
      const { service, prisma } = setup();
      prisma.article.findMany.mockResolvedValueOnce([
        articleRow({
          id: 'a1',
          aiSummary: { points: ['要点一', '要点二', '要点三'], takeaway: '收' },
        }),
        articleRow({ id: 'a2', summary: null }),
      ]);
      prisma.article.count.mockResolvedValueOnce(2);
      prisma.articleComment.groupBy.mockResolvedValueOnce([
        { articleId: 'a1', _count: { _all: 5 } },
      ]);

      const res = await service.list('acc1', StaffInfoListQuerySchema.parse({}));
      expect(res.data).toEqual([
        expect.objectContaining({ id: 'a1', aiOneLine: '要点一', commentsCount: 5 }),
        expect.objectContaining({ id: 'a2', aiOneLine: null, commentsCount: 0 }),
      ]);
    });
  });

  describe('未读计数与已读（M5-N1）', () => {
    it('未读数 = 员工可见 ∩ 未读（reads none）', async () => {
      const { service, prisma } = setup();
      prisma.article.count.mockResolvedValueOnce(3);
      await expect(service.unreadCount('acc1')).resolves.toEqual({ count: 3 });
      expect(prisma.article.count).toHaveBeenCalledWith({
        where: expect.objectContaining({
          audience: { in: ['STAFF', 'BOTH'] },
          reads: { none: { staffAccountId: 'acc1' } },
        }),
      });
    });

    it('标已读：先可见性校验再幂等 upsert（update 不刷新首读时间）', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce({ id: 'a1' });
      await expect(service.markRead('acc1', 'a1')).resolves.toEqual({ read: true });
      expect(prisma.staffArticleRead.upsert).toHaveBeenCalledWith({
        where: { articleId_staffAccountId: { articleId: 'a1', staffAccountId: 'acc1' } },
        create: { articleId: 'a1', staffAccountId: 'acc1' },
        update: {},
      });
    });

    it('标已读对员工不可见文章 404 且不落库（顾客端文章不可标）', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce(null);
      await expect(service.markRead('acc1', 'a1')).rejects.toThrow(NotFoundException);
      expect(prisma.staffArticleRead.upsert).not.toHaveBeenCalled();
    });

    it('全部已读：批量 createMany + skipDuplicates，返回新建行数', async () => {
      const { service, prisma } = setup();
      prisma.article.findMany.mockResolvedValueOnce([{ id: 'a1' }, { id: 'a2' }]);
      prisma.staffArticleRead.createMany.mockResolvedValueOnce({ count: 2 });
      await expect(service.markAllRead('acc1')).resolves.toEqual({ updated: 2 });
    });

    it('无可读文章时全部已读直接返回 0，不发 createMany', async () => {
      const { service, prisma } = setup();
      prisma.article.findMany.mockResolvedValueOnce([]);
      await expect(service.markAllRead('acc1')).resolves.toEqual({ updated: 0 });
      expect(prisma.staffArticleRead.createMany).not.toHaveBeenCalled();
    });
  });

  describe('详情（M5-N2 评论填充）', () => {
    it('详情带 VISIBLE 评论正序 + myLiked 标 + aiSummary 透传（无缓存 null）', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce(articleRow({ id: 'a1' }));
      prisma.articleComment.findMany.mockResolvedValueOnce([
        {
          id: 'c1',
          authorType: 'USER',
          authorName: '顾客甲',
          authorRole: null,
          storeName: null,
          content: '好文',
          likesCount: 2,
          createdAt: new Date('2026-12-01'),
        },
        {
          id: 'c2',
          authorType: 'ADMIN_OFFICIAL',
          authorName: '罗丽芬总部',
          authorRole: null,
          storeName: null,
          content: '官方回复',
          likesCount: 0,
          createdAt: new Date('2026-12-02'),
        },
      ]);
      prisma.articleCommentLike.findMany.mockResolvedValueOnce([{ commentId: 'c2' }]);

      const detail = await service.getDetail(STAFF, 'a1');
      expect(detail.comments).toEqual([
        expect.objectContaining({ id: 'c1', myLiked: false }),
        expect.objectContaining({ id: 'c2', myLiked: true }),
      ]);
      expect(detail.aiSummary).toBeNull();
    });

    it('评论查询 where 只含 VISIBLE + 未删（HIDDEN 不进详情）', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce(articleRow({ id: 'a1' }));
      await service.getDetail(STAFF, 'a1');
      expect(prisma.articleComment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ articleId: 'a1', status: 'VISIBLE', deletedAt: null }),
          orderBy: { createdAt: 'asc' },
        }),
      );
    });

    it('myLiked 只按 STAFF 身份查（与顾客身份隔离）', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce(articleRow({ id: 'a1' }));
      await service.getDetail(STAFF, 'a1');
      expect(prisma.articleCommentLike.findMany).toHaveBeenCalledWith({
        where: { identityType: 'STAFF', identityId: 'acc1', comment: { articleId: 'a1' } },
        select: { commentId: true },
      });
    });

    it('顾客端/不存在文章 404', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce(null);
      await expect(service.getDetail(STAFF, 'a1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('AI 总结（M5-N2 缓存契约）', () => {
    it('有缓存直接返回 cached=true，不调懒生成', async () => {
      const { service, prisma, summary } = setup();
      const cached = { points: ['一', '二', '三'], takeaway: '收', generatedAt: 't' };
      prisma.article.findFirst.mockResolvedValueOnce(articleRow({ id: 'a1', aiSummary: cached }));
      await expect(service.getOrCreateSummary(STAFF, 'a1')).resolves.toEqual({
        aiSummary: cached,
        cached: true,
      });
      expect(summary.generate).not.toHaveBeenCalled();
    });

    it('无缓存走懒生成，cached=false', async () => {
      const { service, prisma, summary } = setup();
      prisma.article.findFirst.mockResolvedValueOnce(articleRow({ id: 'a1' }));
      const res = await service.getOrCreateSummary(STAFF, 'a1');
      expect(res.cached).toBe(false);
      expect(summary.generate).toHaveBeenCalledWith(STAFF, expect.objectContaining({ id: 'a1' }));
    });

    it('文章不可见 404，不生成', async () => {
      const { service, prisma, summary } = setup();
      prisma.article.findFirst.mockResolvedValueOnce(null);
      await expect(service.getOrCreateSummary(STAFF, 'a1')).rejects.toThrow(NotFoundException);
      expect(summary.generate).not.toHaveBeenCalled();
    });
  });

  describe('员工留言（M5-N2 违禁词）', () => {
    it('违禁词命中 422 且不落库', async () => {
      const { service, prisma, compliance } = setup();
      compliance.checkWords.mockReturnValueOnce({ ok: false, words: ['第一'] });
      prisma.article.findFirst.mockResolvedValueOnce({ id: 'a1' });
      await expect(service.addComment(STAFF, 'a1', '全网第一的好文章')).rejects.toThrow(
        UnprocessableEntityException,
      );
      expect(prisma.articleComment.create).not.toHaveBeenCalled();
    });

    it('通过：authorType=STAFF + 影子账户快照（角色/门店）', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce({ id: 'a1' });
      prisma.articleComment.create.mockResolvedValueOnce({
        id: 'c1',
        authorType: 'STAFF',
        authorName: '张小丽',
        authorRole: '店长',
        storeName: '滨江店',
        content: '学到了',
        likesCount: 0,
        createdAt: new Date(),
      });
      const res = await service.addComment(STAFF, 'a1', '学到了');
      expect(prisma.articleComment.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          articleId: 'a1',
          authorType: 'STAFF',
          authorId: 'acc1',
          authorName: '张小丽',
          authorRole: '店长',
          storeName: '滨江店',
          content: '学到了',
          status: 'VISIBLE',
        }),
        select: expect.anything(),
      });
      expect(res).toMatchObject({ authorRole: '店长', myLiked: false });
    });

    it('文章不可见 404 不落库（顾客端文章员工不可评）', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce(null);
      await expect(service.addComment(STAFF, 'a1', '学到了')).rejects.toThrow(NotFoundException);
      expect(prisma.articleComment.create).not.toHaveBeenCalled();
    });
  });

  describe('点赞（M5-N2 幂等与身份隔离）', () => {
    it('未赞 → create + likesCount increment，liked=true', async () => {
      const { service, prisma } = setup();
      prisma.articleComment.findFirst.mockResolvedValueOnce({ id: 'c1', likesCount: 1 });
      prisma.articleCommentLike.findUnique.mockResolvedValueOnce(null);
      prisma.articleComment.update.mockResolvedValueOnce({ likesCount: 2 });
      await expect(service.toggleCommentLike(STAFF, 'c1')).resolves.toEqual({
        liked: true,
        likesCount: 2,
      });
      expect(prisma.articleCommentLike.create).toHaveBeenCalledWith({
        data: { commentId: 'c1', identityType: 'STAFF', identityId: 'acc1' },
      });
    });

    it('已赞再调 = 取消（delete + decrement），liked=false（幂等）', async () => {
      const { service, prisma } = setup();
      prisma.articleComment.findFirst.mockResolvedValue({ id: 'c1', likesCount: 2 });
      prisma.articleCommentLike.findUnique.mockResolvedValueOnce({ id: 'like1' });
      prisma.articleComment.update.mockResolvedValueOnce({ likesCount: 1 });
      await expect(service.toggleCommentLike(STAFF, 'c1')).resolves.toEqual({
        liked: false,
        likesCount: 1,
      });
      expect(prisma.articleCommentLike.delete).toHaveBeenCalledWith({ where: { id: 'like1' } });
    });

    it('重复取消：likesCount 减到负值时钳回 0', async () => {
      const { service, prisma } = setup();
      prisma.articleComment.findFirst.mockResolvedValue({ id: 'c1', likesCount: 0 });
      prisma.articleCommentLike.findUnique.mockResolvedValueOnce({ id: 'like1' });
      prisma.articleComment.update.mockResolvedValueOnce({ likesCount: -1 });
      await expect(service.toggleCommentLike(STAFF, 'c1')).resolves.toEqual({
        liked: false,
        likesCount: 0,
      });
    });

    it('并发双击撞唯一键：按幂等已赞返回当前计数', async () => {
      const { service, prisma } = setup();
      prisma.articleComment.findFirst.mockResolvedValueOnce({ id: 'c1', likesCount: 3 });
      prisma.articleCommentLike.findUnique.mockResolvedValueOnce(null);
      prisma.articleCommentLike.create.mockRejectedValueOnce(new Error('P2002 unique'));
      await expect(service.toggleCommentLike(STAFF, 'c1')).resolves.toEqual({
        liked: true,
        likesCount: 3,
      });
    });

    it('点赞对象必须挂在员工可见文章上（CUSTOMER-only 文章 404）', async () => {
      const { service, prisma } = setup();
      prisma.articleComment.findFirst.mockResolvedValueOnce(null);
      await expect(service.toggleCommentLike(STAFF, 'c1')).rejects.toThrow(NotFoundException);
      expect(prisma.articleCommentLike.create).not.toHaveBeenCalled();
    });
  });

  describe('查询 schema（zod strict，M5-N1）', () => {
    it('page/pageSize 缺省 1/20，字符串数字 coerce', () => {
      expect(StaffInfoListQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
      expect(StaffInfoListQuerySchema.parse({ page: '2', pageSize: '10' })).toEqual({
        page: 2,
        pageSize: 10,
      });
    });

    it('未知字段拒绝；越界 pageSize 拒绝', () => {
      expect(() => StaffInfoListQuerySchema.parse({ foo: 1 })).toThrow();
      expect(() => StaffInfoListQuerySchema.parse({ pageSize: 51 })).toThrow();
      expect(() => StaffInfoListQuerySchema.parse({ page: 0 })).toThrow();
    });
  });
});
