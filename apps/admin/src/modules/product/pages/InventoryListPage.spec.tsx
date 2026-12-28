import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';

const mocks = vi.hoisted(() => ({
  inventory: {
    list: { query: vi.fn() },
    logs: { query: vi.fn() },
    getSettings: { query: vi.fn() },
    updateSettings: { mutate: vi.fn() },
    adjust: { mutate: vi.fn() },
  },
  productCategory: {
    list: { query: vi.fn() },
  },
  product: {
    getMany: { query: vi.fn() },
  },
}));

const authState = vi.hoisted(() => ({
  user: { roles: [{ slug: 'super_admin' }], permissions: [] as string[] },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mocks,
}));

vi.mock('../../../shared/auth', () => ({
  useAuth: () => ({ user: authState.user }),
}));

if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
}

import { InventoryListPage } from './InventoryListPage';

const BASE_ROWS = [
  {
    id: 'p1',
    name: '精华面霜',
    slug: 'essence-cream',
    coverImage: null,
    categoryId: 'c1',
    categoryName: '面霜',
    status: 'ACTIVE',
    stock: 3,
    lowStockThreshold: null,
    effectiveThreshold: 5,
    isLow: true,
    stockState: 'LOW',
    updatedAt: '2026-12-26T00:00:00.000Z',
    lastAdjustment: { createdAt: '2026-12-26T08:30:00.000Z', operatorName: '管理员甲' },
  },
  {
    id: 'p2',
    name: '补水面膜',
    slug: 'mask',
    coverImage: null,
    categoryId: 'c2',
    categoryName: '面膜',
    status: 'ACTIVE',
    stock: 0,
    lowStockThreshold: 5,
    effectiveThreshold: 5,
    isLow: false,
    stockState: 'OUT',
    updatedAt: '2026-12-26T00:00:00.000Z',
    lastAdjustment: null,
  },
  {
    id: 'p3',
    name: '温和洁面乳',
    slug: 'cleanser',
    coverImage: null,
    categoryId: null,
    categoryName: null,
    status: 'DRAFT',
    stock: null,
    lowStockThreshold: null,
    effectiveThreshold: 5,
    isLow: false,
    stockState: 'UNLIMITED',
    updatedAt: '2026-12-26T00:00:00.000Z',
    lastAdjustment: null,
  },
];

function lastListCall() {
  const calls = mocks.inventory.list.query.mock.calls;
  return calls[calls.length - 1]?.[0];
}

describe('InventoryListPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.user = { roles: [{ slug: 'super_admin' }], permissions: [] };
    mocks.inventory.list.query.mockResolvedValue({
      list: BASE_ROWS,
      total: 3,
      summary: { totalProducts: 12, lowCount: 2, outCount: 1, unlimitedCount: 4 },
    });
    mocks.inventory.getSettings.query.mockResolvedValue({ lowStockThreshold: 5 });
    mocks.inventory.updateSettings.mutate.mockResolvedValue({ lowStockThreshold: 8 });
    mocks.inventory.logs.query.mockResolvedValue({ list: [], total: 0, page: 1, pageSize: 10 });
    mocks.productCategory.list.query.mockResolvedValue([
      { id: 'c1', name: '面霜' },
      { id: 'c2', name: '面膜' },
    ]);
    mocks.product.getMany.query.mockResolvedValue({ items: [] });
  });

  it('展示汇总卡、全局阈值，列表按库存状态渲染低库存/售罄/不限', async () => {
    renderWithProviders(<InventoryListPage />, { route: '/products?tab=inventory' });

    expect(await screen.findByText('精华面霜')).toBeInTheDocument();
    expect(within(screen.getByTestId('stock-summary-card-LOW')).getByText('2')).toBeInTheDocument();
    expect(within(screen.getByTestId('stock-summary-card-OUT')).getByText('1')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('stock-summary-card-UNLIMITED')).getByText('4'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('stock-summary-card-ALL')).getByText('12'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('全局低库存阈值').length).toBe(1);
    expect(screen.getAllByText('默认 5').length).toBeGreaterThanOrEqual(1);
    const lowRow = screen.getByText('精华面霜').closest('tr')!;
    expect(within(lowRow).getByText('低库存')).toBeInTheDocument();
    expect(within(lowRow).getByText('3')).toBeInTheDocument();
    expect(within(lowRow).getByText('面霜')).toBeInTheDocument();
    expect(within(lowRow).getByText('管理员甲')).toBeInTheDocument();

    const outRow = screen.getByText('补水面膜').closest('tr')!;
    expect(within(outRow).getAllByText('售罄').length).toBeGreaterThanOrEqual(2);
    expect(within(outRow).getAllByText('—').length).toBeGreaterThanOrEqual(1);

    const unlimitedRow = screen.getByText('温和洁面乳').closest('tr')!;
    expect(within(unlimitedRow).getAllByText('不限').length).toBeGreaterThanOrEqual(2);
    expect(within(unlimitedRow).getAllByText('—').length).toBeGreaterThanOrEqual(1);
  });

  it('点击汇总卡切换 stockState 筛选，再次点击或点全部清除', async () => {
    renderWithProviders(<InventoryListPage />, { route: '/products?tab=inventory' });
    await screen.findByText('精华面霜');

    fireEvent.click(screen.getByTestId('stock-summary-card-LOW'));
    await waitFor(() => expect(lastListCall()).toMatchObject({ stockState: 'LOW', page: 1 }));
    expect(lastListCall()).not.toHaveProperty('status');

    fireEvent.click(screen.getByTestId('stock-summary-card-LOW'));
    await waitFor(() => expect(lastListCall()).not.toHaveProperty('stockState'));

    fireEvent.click(screen.getByTestId('stock-summary-card-OUT'));
    await waitFor(() => expect(lastListCall()).toMatchObject({ stockState: 'OUT' }));
  });

  it('Segmented 切换库存状态、关键词防抖搜索和刷新', async () => {
    renderWithProviders(<InventoryListPage />, { route: '/products?tab=inventory' });
    await screen.findByText('精华面霜');

    fireEvent.click(screen.getByText('不限库存', { selector: '.ant-segmented-item-label' }));
    await waitFor(() => expect(lastListCall()).toMatchObject({ stockState: 'UNLIMITED' }));

    fireEvent.change(screen.getByPlaceholderText('搜索商品名称'), {
      target: { value: '洁面' },
    });
    await waitFor(() => expect(lastListCall()).toMatchObject({ keyword: '洁面' }), {
      timeout: 2000,
    });

    const before = mocks.inventory.list.query.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: /刷\s*新/ }));
    await waitFor(() =>
      expect(mocks.inventory.list.query.mock.calls.length).toBeGreaterThan(before),
    );
  });

  it('URL ?keyword= 带入搜索条件（商品列表库存列跳转联动）', async () => {
    renderWithProviders(<InventoryListPage />, {
      route: '/products?tab=inventory&keyword=%E7%B2%BE%E5%8D%8E',
    });
    await waitFor(() => expect(lastListCall()).toMatchObject({ keyword: '精华', page: 1 }));
  });

  it('有 inventory:adjust 权限：可打开调整抽屉与阈值设置弹窗', async () => {
    authState.user = { roles: [], permissions: ['inventory:read', 'inventory:adjust'] };
    renderWithProviders(<InventoryListPage />, { route: '/products?tab=inventory' });
    await screen.findByText('精华面霜');

    const adjustButtons = screen.getAllByRole('button', { name: '调整库存' });
    fireEvent.click(adjustButtons[0]);
    expect(await screen.findByText('当前库存：')).toBeInTheDocument();
    expect(screen.getByText('确认调整')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '设置阈值' }));
    const modal = await screen.findByText('设置全局低库存阈值');
    expect(modal).toBeInTheDocument();
    const input = document.querySelector(
      '.ant-modal input.ant-input-number-input',
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() =>
      expect(mocks.inventory.updateSettings.mutate).toHaveBeenCalledWith({ lowStockThreshold: 8 }),
    );
  });

  it('无 inventory:adjust 权限：隐藏调整库存与设置阈值入口，保留流水查看', async () => {
    authState.user = { roles: [], permissions: ['inventory:read'] };
    renderWithProviders(<InventoryListPage />, { route: '/products?tab=inventory' });
    await screen.findByText('精华面霜');

    expect(screen.queryByRole('button', { name: '调整库存' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '设置阈值' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '流水' }).length).toBe(3);
  });

  it('点击行「流水」带入 productId；页头「查看全部流水」打开不带 productId 的全量流水', async () => {
    renderWithProviders(<InventoryListPage />, { route: '/products?tab=inventory' });
    await screen.findByText('精华面霜');

    fireEvent.click(screen.getAllByRole('button', { name: '流水' })[0]);
    await waitFor(() =>
      expect(mocks.inventory.logs.query).toHaveBeenCalledWith(
        expect.objectContaining({ productId: 'p1', page: 1, pageSize: 10 }),
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: '查看全部流水' }));
    await waitFor(() => {
      const calls = mocks.inventory.logs.query.mock.calls;
      expect(calls[calls.length - 1][0]).not.toHaveProperty('productId');
    });
  });

  it('加载失败展示错误态与重试按钮', async () => {
    mocks.inventory.list.query.mockRejectedValue(new Error('库存列表加载失败'));
    renderWithProviders(<InventoryListPage />, { route: '/products?tab=inventory' });

    expect(await screen.findByText('库存列表加载失败')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /重\s*试/ })).toBeInTheDocument();
  });
});
