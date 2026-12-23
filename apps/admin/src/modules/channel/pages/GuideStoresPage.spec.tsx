import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithAntd } from '../../../test/render';

const mockTrpc = vi.hoisted(() => ({
  channel: {
    guide: {
      stores: { query: vi.fn() },
    },
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mockTrpc,
}));

// antd Table 依赖 ResizeObserver（jsdom 未内置）
if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
}

import { GuideStoresPage } from './GuideStoresPage';
import { aggregateStores, deriveDealerOptions, mergeDealerOptions } from '../utils/guide-stores';

const RESPONSE = {
  generatedAt: '2026-12-23T02:00:00.000Z',
  guides: [
    {
      guideExtId: 11,
      name: '张美导',
      guideCode: 'G0001',
      phoneTail: '8000',
      status: 1,
      ownerType: 'DEALER' as const,
      dealerId: 25,
      dealerName: '杭州地区经销',
      storeCount: 2,
      stores: [
        { storeExtId: 88, name: '滨江银泰店', dealerId: 25, dealerName: '杭州地区经销' },
        { storeExtId: 89, name: '西湖文化广场店', dealerId: 25, dealerName: '杭州地区经销' },
      ],
    },
    {
      guideExtId: 12,
      name: '总部美导',
      guideCode: null,
      phoneTail: null,
      status: 1,
      ownerType: 'HQ' as const,
      dealerId: 1,
      dealerName: '总部',
      storeCount: 1,
      stores: [{ storeExtId: 88, name: '滨江银泰店', dealerId: 25, dealerName: '杭州地区经销' }],
    },
  ],
};

describe('guide-stores 纯函数', () => {
  it('aggregateStores：同一门店去重并合并负责美导姓名', () => {
    const rows = aggregateStores(RESPONSE.guides);
    const byId = Object.fromEntries(rows.map((r) => [r.storeExtId, r]));
    expect(Object.keys(byId)).toHaveLength(2);
    expect(byId[88].guides).toEqual(['张美导', '总部美导']);
    expect(byId[89].guides).toEqual(['张美导']);
  });

  it('deriveDealerOptions / mergeDealerOptions：去重且不因过滤响应塌缩', () => {
    const derived = deriveDealerOptions(RESPONSE.guides);
    expect(derived).toEqual([
      { value: 1, label: '总部' },
      { value: 25, label: '杭州地区经销' },
    ]);
    const merged = mergeDealerOptions(derived, [{ value: 30, label: '新建经销' }]);
    expect(merged.map((o) => o.value)).toEqual([1, 25, 30]);
    // 重复 value 保留旧标签
    expect(mergeDealerOptions(derived, [{ value: 25, label: '改名后' }])).toEqual(derived);
  });
});

describe('GuideStoresPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTrpc.channel.guide.stores.query.mockResolvedValue(RESPONSE);
  });

  it('首屏加载按美导视图：归属经销商/总部、门店数与门店标签', async () => {
    renderWithAntd(<GuideStoresPage />);
    expect(await screen.findByText('张美导')).toBeInTheDocument();
    expect(screen.getByText('总部美导')).toBeInTheDocument();
    expect(screen.getByText('G0001')).toBeInTheDocument();
    expect(screen.getByText('杭州地区经销')).toBeInTheDocument();
    expect(screen.getAllByText('滨江银泰店').length).toBeGreaterThan(0);
    expect(screen.getByText('西湖文化广场店')).toBeInTheDocument();
    expect(mockTrpc.channel.guide.stores.query).toHaveBeenCalledWith({});
  });

  it('切到按门店视图：门店聚合与负责美导标签', async () => {
    renderWithAntd(<GuideStoresPage />);
    await screen.findByText('张美导');
    fireEvent.click(screen.getByRole('tab', { name: /按门店看/ }));
    expect(await screen.findByText('按门店看（2）')).toBeInTheDocument();
    expect(screen.getByText('门店编号')).toBeInTheDocument();
    expect(screen.getByText('负责美导')).toBeInTheDocument();
    expect(screen.getAllByText('滨江银泰店').length).toBeGreaterThan(0);
  });

  it('搜索与经销商过滤走服务端参数透传', async () => {
    renderWithAntd(<GuideStoresPage />);
    await screen.findByText('张美导');

    const input = screen.getByPlaceholderText('搜索美导姓名 / 编号 / 门店名');
    fireEvent.change(input, { target: { value: ' 银泰 ' } });
    fireEvent.click(screen.getByRole('button', { name: /搜\s*索/ }));
    await waitFor(() =>
      expect(mockTrpc.channel.guide.stores.query).toHaveBeenCalledWith({ keyword: '银泰' }),
    );
  });

  it('加载失败显示错误态并可重试', async () => {
    mockTrpc.channel.guide.stores.query.mockRejectedValueOnce(new Error('上游不可用'));
    renderWithAntd(<GuideStoresPage />);
    expect(await screen.findByText('加载失败')).toBeInTheDocument();
    expect(screen.getByText('上游不可用')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }));
    await waitFor(() => expect(mockTrpc.channel.guide.stores.query).toHaveBeenCalledTimes(2));
  });

  it('空数据展示空态', async () => {
    mockTrpc.channel.guide.stores.query.mockResolvedValueOnce({
      generatedAt: '2026-12-23T02:00:00.000Z',
      guides: [],
    });
    renderWithAntd(<GuideStoresPage />);
    expect(await screen.findByText('暂无美导数据')).toBeInTheDocument();
  });
});
