import { type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';

const mocks = vi.hoisted(() => ({
  updateMutate: vi.fn(),
  deleteMutate: vi.fn(),
  createMutate: vi.fn(),
  setFilters: vi.fn(),
}));

const ROW = {
  id: 'pc_1',
  name: '精华',
  sort: 10,
  status: 'ACTIVE',
  displayOnly: true,
  productCount: 3,
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
};

vi.mock('@refinedev/core', () => ({
  useTable: () => ({
    tableQuery: {
      data: { data: [ROW], total: 1 },
      isLoading: false,
      refetch: vi.fn(),
    },
    currentPage: 1,
    setCurrentPage: vi.fn(),
    pageSize: 10,
    setPageSize: vi.fn(),
    setFilters: mocks.setFilters,
  }),
  useCreate: () => ({ mutate: mocks.createMutate }),
  useUpdate: () => ({ mutate: mocks.updateMutate }),
  useDelete: () => ({ mutate: mocks.deleteMutate }),
  useDeleteMany: () => ({ mutate: vi.fn() }),
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => ({}),
}));
vi.mock('../../../shared/auth/AuthContext', () => ({
  useAuth: () => ({
    user: { roles: [{ slug: 'super_admin' }], permissions: [] },
  }),
}));
vi.mock('../../../shared/components/PermissionGuard', () => ({
  PermissionGuard: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
}

import { ProductCategoryListPage } from './ProductCategoryListPage';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ProductCategoryListPage', () => {
  it('展示名称/排序/状态/仅展示标签/关联商品数，启用分类可点击停用并调用 update', async () => {
    renderWithProviders(<ProductCategoryListPage />, { route: '/products' });
    expect(await screen.findByText('精华')).toBeInTheDocument();
    expect(screen.getByText('10')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('仅展示不售卖')).toBeInTheDocument();
    expect(screen.getAllByText('启用').length).toBeGreaterThanOrEqual(1);

    const stopBtn = screen.getByRole('button', { name: '停用' });
    fireEvent.click(stopBtn);
    await waitFor(() =>
      expect(mocks.updateMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          resource: 'productCategory',
          id: 'pc_1',
          meta: { action: 'update' },
          values: { status: 'ARCHIVED' },
        }),
        expect.any(Object),
      ),
    );
  });

  it('列表面板包含新增分类入口与搜索框', async () => {
    renderWithProviders(<ProductCategoryListPage />, { route: '/products' });
    expect(await screen.findByText('精华')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /新建/ })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('搜索分类名称')).toBeInTheDocument();
  });
});
