import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { StaffInfoListQuerySchema } from '@meiliclub/shared';
import { StaffInfoService } from './staff-info.service';

/**
 * M5-N1 员工端资讯面单测：受众矩阵（员工侧）、已读幂等、未读计数、置顶排序。
 * Prisma 按 staff 模块既有 spec 范式 mock（不起 Nest 测试模块）。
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
    ...partial,
  };
}

describe('StaffInfoService 员工端资讯面（M5-N1）', () => {
  function setup() {
    const prisma = {
      article: {
        findMany: vi.fn(async () => []),
        count: vi.fn(async () => 0),
        findFirst: vi.fn(async () => null),
      },
      staffArticleRead: {
        findMany: vi.fn(async () => []),
        findUnique: vi.fn(async () => null),
        upsert: vi.fn(async () => ({})),
        createMany: vi.fn(async () => ({ count: 0 })),
      },
    };
    return { service: new StaffInfoService(prisma as any), prisma };
  }

  describe('受众过滤与排序', () => {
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
      // where.audience 只允许 STAFF/BOTH；CUSTOMER 落库行被数据库侧排除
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
    it('行带 unread/commentsCount/aiOneLine；已读文章 unread=false；aiOneLine 取 summary', async () => {
      const { service, prisma } = setup();
      prisma.article.findMany.mockResolvedValueOnce([
        articleRow({ id: 'a1', summary: '一句话' }),
        articleRow({ id: 'a2', summary: null }),
      ]);
      prisma.article.count.mockResolvedValueOnce(2);
      prisma.staffArticleRead.findMany.mockResolvedValueOnce([{ articleId: 'a2' }]);

      const res = await service.list('acc1', StaffInfoListQuerySchema.parse({}));
      expect(res.data).toEqual([
        expect.objectContaining({ id: 'a1', unread: true, commentsCount: 0, aiOneLine: '一句话' }),
        expect.objectContaining({ id: 'a2', unread: false, commentsCount: 0, aiOneLine: null }),
      ]);
      expect(res).toMatchObject({ total: 2, page: 1, pageSize: 20, totalPages: 1 });
    });
  });

  describe('未读计数与已读', () => {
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

    it('重复标已读走同一 upsert（唯一键兜底，不产生第二行）', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValue({ id: 'a1' });
      await service.markRead('acc1', 'a1');
      await service.markRead('acc1', 'a1');
      expect(prisma.staffArticleRead.upsert).toHaveBeenCalledTimes(2);
      expect(prisma.staffArticleRead.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ update: {} }),
      );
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
      expect(prisma.staffArticleRead.createMany).toHaveBeenCalledWith({
        data: [
          { articleId: 'a1', staffAccountId: 'acc1' },
          { articleId: 'a2', staffAccountId: 'acc1' },
        ],
        skipDuplicates: true,
      });
    });

    it('无可读文章时全部已读直接返回 0，不发 createMany', async () => {
      const { service, prisma } = setup();
      prisma.article.findMany.mockResolvedValueOnce([]);
      await expect(service.markAllRead('acc1')).resolves.toEqual({ updated: 0 });
      expect(prisma.staffArticleRead.createMany).not.toHaveBeenCalled();
    });
  });

  describe('详情', () => {
    it('详情全文 + read 标 + comments 空数组（N2 填充）', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce(articleRow({ id: 'a1' }));
      prisma.staffArticleRead.findUnique.mockResolvedValueOnce({ readAt: new Date() });
      const detail = await service.getDetail('acc1', 'a1');
      expect(detail).toMatchObject({ id: 'a1', read: true, comments: [] });
    });

    it('未读详情 read=false', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce(articleRow({ id: 'a1' }));
      prisma.staffArticleRead.findUnique.mockResolvedValueOnce(null);
      const detail = await service.getDetail('acc1', 'a1');
      expect(detail.read).toBe(false);
    });

    it('顾客端/不存在文章 404', async () => {
      const { service, prisma } = setup();
      prisma.article.findFirst.mockResolvedValueOnce(null);
      await expect(service.getDetail('acc1', 'a1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('查询 schema（zod strict）', () => {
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
