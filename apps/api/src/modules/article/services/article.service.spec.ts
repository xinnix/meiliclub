import { describe, expect, it, vi } from 'vitest';
import { ArticleService } from './article.service';

/**
 * M5-N1 公开端受众过滤回归：audience 三值 × 公开可见性矩阵。
 * 存量文章默认 CUSTOMER，公开行为必须零感知（方案 §八.5）。
 */
describe('ArticleService 公开端受众过滤（M5-N1）', () => {
  function setup() {
    const prisma = {
      article: {
        findMany: vi.fn(async () => []),
        findFirst: vi.fn(async () => null),
        update: vi.fn(),
      },
    };
    return { service: new ArticleService(prisma as any), prisma };
  }

  it('列表 where 过滤 audience ∈ {CUSTOMER, BOTH}，排序先例不变', async () => {
    const { service, prisma } = setup();
    await service.listPublished(20);
    expect(prisma.article.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'PUBLISHED',
          deletedAt: null,
          audience: { in: ['CUSTOMER', 'BOTH'] },
        },
        orderBy: [{ isPinned: 'desc' }, { sort: 'asc' }, { publishedAt: 'desc' }],
        select: expect.objectContaining({ isPopup: true }),
      }),
    );
  });

  it('列表出参 select 带 displayType（头图/弹窗/普通），默认存量 NORMAL', async () => {
    const { service, prisma } = setup();
    await service.listPublished(20);
    expect(prisma.article.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ displayType: true }),
      }),
    );
  });

  it('详情同样过滤受众：STAFF-only 文章查无且不进浏览量自增分支', async () => {
    const { service, prisma } = setup();
    prisma.article.findFirst.mockResolvedValueOnce(null);
    await expect(service.getPublishedById('a1')).resolves.toBeNull();
    expect(prisma.article.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ audience: { in: ['CUSTOMER', 'BOTH'] } }),
      }),
    );
    expect(prisma.article.update).not.toHaveBeenCalled();
  });

  it('命中 CUSTOMER 文章照旧自增浏览量（公开行为不变）', async () => {
    const { service, prisma } = setup();
    const row = { id: 'a1', audience: 'CUSTOMER' };
    prisma.article.findFirst.mockResolvedValueOnce(row);
    await expect(service.getPublishedById('a1')).resolves.toBe(row);
    expect(prisma.article.update).toHaveBeenCalledWith({
      where: { id: 'a1' },
      data: { viewCount: { increment: 1 } },
    });
  });
});
