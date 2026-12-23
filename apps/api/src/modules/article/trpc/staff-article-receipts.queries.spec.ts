import { describe, expect, it, vi } from 'vitest';
import { listStaffArticleReads, listStaffContentReceipts } from './staff-article-receipts.queries';

describe('staff-article-receipts.queries 只读查询（盲区 3B）', () => {
  it('listStaffArticleReads 按文章汇总已读人数并返回最近阅读记录（不回传手机号）', async () => {
    const findManyReads = vi.fn().mockResolvedValue([
      {
        id: 'rd_1',
        articleId: 'art_1',
        staffAccountId: 'sa_1',
        readAt: new Date('2026-12-22T11:00:00.000Z'),
        article: {
          id: 'art_1',
          title: '冬季屏障修护培训手册',
          category: '专业培训',
          audience: 'STAFF',
          status: 'PUBLISHED',
        },
        staffAccount: {
          id: 'sa_1',
          name: '王店长',
          scope: 'STORE',
          dealerName: '滨江旗舰店',
          staffExtId: 1001,
        },
      },
    ]);

    const prisma: any = {
      staffArticleRead: {
        groupBy: vi.fn().mockResolvedValue([
          {
            articleId: 'art_1',
            _count: { id: 18 },
            _max: { readAt: new Date('2026-12-22T11:00:00.000Z') },
          },
        ]),
        findMany: findManyReads,
        count: vi.fn().mockResolvedValue(18),
      },
      article: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'art_1',
            title: '冬季屏障修护培训手册',
            category: '专业培训',
            audience: 'STAFF',
            status: 'PUBLISHED',
            publishedAt: new Date('2026-12-10T00:00:00.000Z'),
          },
        ]),
      },
    };

    const res = await listStaffArticleReads(prisma, { articleId: 'art_1', keyword: '王店长' });
    const selectArg = findManyReads.mock.calls[0][0].select;
    expect(selectArg.staffAccount.select.phone).toBeUndefined();

    expect(res.articleStats).toEqual([
      expect.objectContaining({
        articleId: 'art_1',
        title: '冬季屏障修护培训手册',
        readCount: 18,
      }),
    ]);
    expect(res.items).toHaveLength(1);
    expect(res.total).toBe(18);
  });

  it('listStaffContentReceipts 汇总状态并规范化 publishedPlatforms', async () => {
    const findManyReceipts = vi.fn().mockResolvedValue([
      {
        id: 'rc_1',
        contentTaskId: 'ct_1',
        staffAccountId: 'sa_1',
        status: 'PUBLISHED',
        remix: { xhs: { title: '冬日补水秘籍' } },
        publishedPlatforms: ['WECOM_MOMENT', 'XIAOHONGSHU'],
        publishedAt: new Date('2026-12-22T14:00:00.000Z'),
        createdAt: new Date('2026-12-21T09:00:00.000Z'),
        updatedAt: new Date('2026-12-22T14:00:00.000Z'),
        contentTask: {
          id: 'ct_1',
          title: '双旦水光邀约文案包',
          channel: 'WECOM_MOMENT',
          contentType: 'COPY',
          status: 'READY',
          staffDispatchedAt: new Date('2026-12-20T09:00:00.000Z'),
        },
        staffAccount: {
          id: 'sa_1',
          name: '王店长',
          scope: 'STORE',
          dealerName: '滨江旗舰店',
          staffExtId: 1001,
        },
      },
    ]);

    const prisma: any = {
      staffContentReceipt: {
        groupBy: vi.fn().mockResolvedValue([
          { status: 'ALLOCATED', _count: { id: 5 } },
          { status: 'REMIXED', _count: { id: 3 } },
          { status: 'PUBLISHED', _count: { id: 7 } },
        ]),
        findMany: findManyReceipts,
        count: vi.fn().mockResolvedValue(1),
      },
    };

    const res = await listStaffContentReceipts(prisma, { status: 'PUBLISHED', keyword: '双旦' });
    const selectArg = findManyReceipts.mock.calls[0][0].select;
    expect(selectArg.staffAccount.select.phone).toBeUndefined();

    expect(res.summary).toEqual({
      totalCount: 15,
      allocatedCount: 5,
      remixedCount: 3,
      publishedCount: 7,
    });
    expect(res.items[0]).toMatchObject({
      id: 'rc_1',
      status: 'PUBLISHED',
      hasRemix: true,
      publishedPlatforms: ['WECOM_MOMENT', 'XIAOHONGSHU'],
    });
  });
});
