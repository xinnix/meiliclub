import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';
import { EmbeddedContext } from '../EmbeddedContext';
import { StandardListPage } from './StandardListPage';

vi.mock('@refinedev/core', () => ({
  useTable: () => ({
    tableQuery: {
      data: {
        data: [
          { id: '1', name: '记录一' },
          { id: '2', name: '记录二' },
        ],
        total: 2,
      },
      isLoading: false,
      refetch: vi.fn(),
    },
    currentPage: 1,
    setCurrentPage: vi.fn(),
    pageSize: 10,
    setPageSize: vi.fn(),
    setFilters: vi.fn(),
  }),
  useCreate: () => ({ mutate: vi.fn() }),
  useUpdate: () => ({ mutate: vi.fn() }),
  useDelete: () => ({ mutate: vi.fn() }),
  useDeleteMany: () => ({ mutate: vi.fn() }),
}));

vi.mock('../../auth/AuthContext', () => ({
  useAuth: () => ({
    user: { roles: [{ slug: 'super_admin' }], permissions: [] },
  }),
}));

const COLUMNS = [{ title: '名称', dataIndex: 'name', key: 'name' }];

describe('StandardListPage（Phase 1 升级）', () => {
  it('未配置批量操作时，不渲染左侧行多选复选框（消除只读日志页 checkbox 噪音）', () => {
    const { container } = renderWithProviders(
      <StandardListPage resource="log" title="通知日志" columns={COLUMNS} hideCreateButton />,
    );
    expect(screen.getByRole('heading', { name: '通知日志' })).toBeInTheDocument();
    expect(screen.getByText('记录一')).toBeInTheDocument();
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
  });

  it('显式开启 enableBatchDelete 时才渲染行多选复选框', () => {
    const { container } = renderWithProviders(
      <StandardListPage
        resource="item"
        title="可批量删除列表"
        columns={COLUMNS}
        enableBatchDelete
        permissions={{ delete: 'item:delete' }}
      />,
    );
    expect(container.querySelectorAll('input[type="checkbox"]').length).toBeGreaterThan(0);
  });

  it('embedded=true 或处于 EmbeddedContext 中时不渲染重复大标题', () => {
    renderWithProviders(
      <EmbeddedContext.Provider value={true}>
        <StandardListPage resource="log" title="嵌入子列表" columns={COLUMNS} hideCreateButton />
      </EmbeddedContext.Provider>,
    );
    expect(screen.queryByRole('heading', { name: '嵌入子列表' })).not.toBeInTheDocument();
    expect(screen.getByText('记录一')).toBeInTheDocument();
  });
});
