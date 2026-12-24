import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';

const mockTrpc = vi.hoisted(() => ({
  skin: {
    report: {
      stats: { query: vi.fn() },
      list: { query: vi.fn() },
      getOne: { query: vi.fn() },
    },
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

import { SkinReportListPage } from './SkinReportListPage';

beforeEach(() => {
  vi.clearAllMocks();
  mockTrpc.skin.report.stats.query.mockResolvedValue({
    totalReports: 28,
    totalTestedUsers: 16,
    recent7DaysUsers: 5,
    recent30DaysUsers: 12,
    skinTypeDistribution: [
      { skinType: '混合性', count: 14 },
      { skinType: '干性', count: 9 },
    ],
    convertedCouponUsers: 8,
    convertedOrderUsers: 4,
    convertedUsers: 9,
    conversionRate: 56.3,
  });
  mockTrpc.skin.report.list.query.mockResolvedValue({
    items: [
      {
        id: 'sr_1',
        userId: 'u_1',
        contactId: 'c_1',
        customerId: 'c_1',
        user: {
          id: 'u_1',
          nickname: '林小美',
          avatar: null,
          phone: '13800138000',
        },
        source: 'SOFT',
        skinType: '混合性',
        concerns: ['缺水干燥', '毛孔粗大'],
        summary: 'T区轻微出油，两颊偏干',
        overallScore: 76,
        recommendCount: 2,
        recommendServiceCount: 1,
        recommendGoodsCount: 1,
        hasPhoto: true,
        hasClaimedCouponAfter: true,
        hasOrderedAfter: true,
        reportedAt: '2026-12-20T10:00:00.000Z',
      },
    ],
    total: 1,
    page: 1,
    pageSize: 20,
    totalPages: 1,
  });
  mockTrpc.skin.report.getOne.query.mockResolvedValue({
    id: 'sr_1',
    userId: 'u_1',
    contactId: 'c_1',
    customerId: 'c_1',
    user: { id: 'u_1', nickname: '林小美', avatar: null, phone: '13800138000' },
    source: 'SOFT',
    skinType: '混合性',
    concerns: ['缺水干燥'],
    summary: 'T区轻微出油，两颊偏干，建议加强补水修护。',
    advice: ['早晚使用温和氨基酸洁面', '加强晚间锁水面霜'],
    answers: { selfSkinType: '混合', mainConcern: '干燥起皮' },
    overallScore: 76,
    metricViews: [
      {
        key: 'hydration',
        name: '水分',
        level: 2,
        levelLabel: '偏低',
        score: 40,
        direction: 'higher',
      },
    ],
    recommend: {
      items: [
        {
          productId: 'svc_1',
          name: '深层水光补水护理',
          reason: '改善两颊缺水起皮',
          price: 298,
          kind: 'service',
        },
        {
          productId: 'prod_1',
          name: '修护保湿精华液',
          reason: '日常锁水维稳',
          price: 398,
          kind: 'goods',
        },
      ],
    },
    hasPhoto: true,
    consentAt: '2026-12-20T09:59:00.000Z',
    hasClaimedCouponAfter: true,
    hasOrderedAfter: true,
    reportedAt: '2026-12-20T10:00:00.000Z',
    createdAt: '2026-12-20T10:00:00.000Z',
  });
});

describe('SkinReportListPage（测肤洞察页）', () => {
  it('渲染顶部 KPI 摘要、测肤列表与客户 360 链接，点击查看报告展示完整维度与冻结推荐快照', async () => {
    renderWithProviders(<SkinReportListPage />);

    expect(await screen.findByText('总测肤次数')).toBeInTheDocument();
    expect(await screen.findByText('累计覆盖 16 位顾客')).toBeInTheDocument();

    const customerLink = await screen.findByRole('link', { name: '林小美' });
    expect(customerLink).toHaveAttribute('href', '/customers/c_1');
    expect(screen.getByText('已领券')).toBeInTheDocument();
    expect(screen.getByText('已下单')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '查看报告' }));
    expect(await screen.findByText('深层水光补水护理')).toBeInTheDocument();
    expect(screen.getByText('修护保湿精华液')).toBeInTheDocument();
    expect(screen.getByText('早晚使用温和氨基酸洁面')).toBeInTheDocument();
  });
});
