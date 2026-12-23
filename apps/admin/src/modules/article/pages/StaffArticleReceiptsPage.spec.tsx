import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';

const mockTrpc = vi.hoisted(() => ({
  article: {
    staffReads: { query: vi.fn() },
    staffContentReceipts: { query: vi.fn() },
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mockTrpc,
}));

if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
}

import { StaffArticleReceiptsPage } from './StaffArticleReceiptsPage';

beforeEach(() => {
  vi.clearAllMocks();
  mockTrpc.article.staffReads.query.mockResolvedValue({
    articleStats: [
      {
        articleId: 'art_1',
        title: '冬季屏障修护培训手册',
        category: '专业培训',
        audience: 'STAFF',
        status: 'PUBLISHED',
        publishedAt: '2026-12-10T00:00:00.000Z',
        readCount: 18,
        lastReadAt: '2026-12-22T11:00:00.000Z',
      },
    ],
    items: [
      {
        id: 'rd_1',
        articleId: 'art_1',
        staffAccountId: 'sa_1',
        readAt: '2026-12-22T11:00:00.000Z',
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
    ],
    total: 1,
    page: 1,
    pageSize: 20,
  });

  mockTrpc.article.staffContentReceipts.query.mockResolvedValue({
    summary: {
      totalCount: 15,
      allocatedCount: 5,
      remixedCount: 3,
      publishedCount: 7,
    },
    items: [
      {
        id: 'rc_1',
        contentTaskId: 'ct_1',
        staffAccountId: 'sa_1',
        status: 'PUBLISHED',
        hasRemix: true,
        publishedPlatforms: ['WECOM_MOMENT', 'XIAOHONGSHU'],
        publishedAt: '2026-12-22T14:00:00.000Z',
        createdAt: '2026-12-21T09:00:00.000Z',
        updatedAt: '2026-12-22T14:00:00.000Z',
        contentTask: {
          id: 'ct_1',
          title: '双旦水光邀约文案包',
          channel: 'WECOM_MOMENT',
          contentType: 'COPY',
          status: 'READY',
          staffDispatchedAt: '2026-12-20T09:00:00.000Z',
        },
        staffAccount: {
          id: 'sa_1',
          name: '王店长',
          scope: 'STORE',
          dealerName: '滨江旗舰店',
          staffExtId: 1001,
        },
      },
    ],
    total: 1,
    page: 1,
    pageSize: 20,
  });
});

describe('StaffArticleReceiptsPage（员工阅读与回执）', () => {
  it('展示资讯阅读汇总与明细，并可切换至内容转发回执视图', async () => {
    renderWithProviders(<StaffArticleReceiptsPage />);

    expect(await screen.findAllByText('冬季屏障修护培训手册')).toHaveLength(2);
    expect(screen.getByText('18 人')).toBeInTheDocument();
    expect(screen.getByText('王店长')).toBeInTheDocument();

    fireEvent.click(screen.getByText('内容转发回执'));
    expect(await screen.findByText('双旦水光邀约文案包')).toBeInTheDocument();
    expect(screen.getByText('企微朋友圈')).toBeInTheDocument();
    expect(screen.getByText('小红书')).toBeInTheDocument();
  });
});
