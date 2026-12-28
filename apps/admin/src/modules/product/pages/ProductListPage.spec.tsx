import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { renderWithProviders } from '../../../test/render';

const mocks = vi.hoisted(() => ({
  updateMutate: vi.fn(),
  deleteMutate: vi.fn(),
  createMutate: vi.fn(),
  productCategory: { list: { query: vi.fn() } },
}));

const authState = vi.hoisted(() => ({
  user: {
    roles: [] as { slug: string }[],
    permissions: ['product:read', 'product:create', 'product:update', 'inventory:read'] as string[],
  },
}));

const ROWS = [
  {
    id: 'p_low',
    name: '精华面霜',
    slug: 'essence-cream',
    priceFen: 15900,
    billingCycle: 'ONE_TIME',
    category: '面霜',
    status: 'ACTIVE',
    stock: 3,
    lowStockThreshold: 5,
    sort: 1,
    createdAt: '2026-12-20T00:00:00.000Z',
  },
  {
    id: 'p_out',
    name: '补水面膜',
    slug: 'mask',
    priceFen: 9900,
    billingCycle: 'ONE_TIME',
    category: '面膜',
    status: 'ACTIVE',
    stock: 0,
    lowStockThreshold: null,
    sort: 2,
    createdAt: '2026-12-20T00:00:00.000Z',
  },
  {
    id: 'p_unlimited',
    name: '洁面乳',
    slug: 'cleanser',
    priceFen: 6900,
    billingCycle: 'ONE_TIME',
    category: '洁面',
    status: 'ACTIVE',
    stock: null,
    lowStockThreshold: null,
    sort: 3,
    createdAt: '2026-12-20T00:00:00.000Z',
  },
];

vi.mock('@refinedev/core', () => ({
  useTable: () => ({
    tableQuery: {
      data: { data: ROWS, total: ROWS.length },
      isLoading: false,
      refetch: vi.fn(),
    },
    currentPage: 1,
    setCurrentPage: vi.fn(),
    pageSize: 10,
    setPageSize: vi.fn(),
    setFilters: vi.fn(),
  }),
  useCreate: () => ({ mutate: mocks.createMutate }),
  useUpdate: () => ({ mutate: mocks.updateMutate }),
  useDelete: () => ({ mutate: mocks.deleteMutate }),
  useDeleteMany: () => ({ mutate: vi.fn() }),
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => ({ productCategory: mocks.productCategory }),
}));

vi.mock('../../../shared/auth', () => ({
  useAuth: () => ({ user: authState.user }),
}));

vi.mock('../../../shared/auth/AuthContext', () => ({
  useAuth: () => ({ user: authState.user }),
}));

vi.mock('../../../shared/components/PermissionGuard', () => ({
  PermissionGuard: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
}

import { ProductListPage } from './ProductListPage';

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location-search">{loc.search}</div>;
}

describe('ProductListPage 库存列与商品表单', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.productCategory.list.query.mockResolvedValue([]);
    authState.user = {
      roles: [],
      permissions: ['product:read', 'product:create', 'product:update', 'inventory:read'],
    };
  });

  it('库存列展示低库存/售罄/不限 Tag；有 inventory:read 时点击跳转库存管理 Tab 带 keyword', async () => {
    renderWithProviders(
      <>
        <ProductListPage />
        <LocationProbe />
      </>,
      { route: '/products' },
    );

    expect(await screen.findByText('精华面霜')).toBeInTheDocument();
    expect(screen.getByText('低库存')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '售罄' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '不限' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '售罄' }));
    await waitFor(() =>
      expect(screen.getByTestId('location-search').textContent).toBe(
        '?tab=inventory&keyword=%E8%A1%A5%E6%B0%B4%E9%9D%A2%E8%86%9C',
      ),
    );
  });

  it('无 inventory:read 权限时库存数字/标签不可跳转', async () => {
    authState.user = { roles: [], permissions: ['product:read'] };
    renderWithProviders(
      <>
        <ProductListPage />
        <LocationProbe />
      </>,
      { route: '/products' },
    );

    expect(await screen.findByText('精华面霜')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '售罄' })).not.toBeInTheDocument();
    expect(screen.getByTestId('location-search')).toHaveTextContent('');
  });

  it('编辑商品提交时不携带 stock（避免绕过库存流水）', async () => {
    renderWithProviders(<ProductListPage />, { route: '/products' });
    expect(await screen.findByText('精华面霜')).toBeInTheDocument();

    const editButtons = screen.getAllByRole('button', { name: /编\s*辑/ });
    fireEvent.click(editButtons[0]);

    expect(await screen.findByText('当前库存')).toBeInTheDocument();
    expect(screen.getByText('库存请到 库存管理 中调整')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /确\s*定/ }));

    await waitFor(() => expect(mocks.updateMutate).toHaveBeenCalled());
    const call = mocks.updateMutate.mock.calls[0][0];
    expect(call).toMatchObject({ resource: 'product', id: 'p_low' });
    expect(call.values).not.toHaveProperty('stock');
    expect(call.values).toHaveProperty('lowStockThreshold', 5);
  });
});
