import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';
import { EmbeddedContext } from '../EmbeddedContext';
import { SourceOriginBadge } from '../SourceOriginBadge';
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

  it('formLayoutMode="drawer" 时点击新建弹出右侧抽屉，且支持 headerBadge 渲染', () => {
    const DummyForm = () => <div>抽屉表单内容</div>;
    renderWithProviders(
      <StandardListPage
        resource="store"
        title="门店管理"
        headerBadge={<SourceOriginBadge source="itemcode" />}
        columns={COLUMNS}
        formComponent={DummyForm}
        formLayoutMode="drawer"
        formWidth={640}
      />,
    );

    expect(screen.getByText('来源：一物一码中台')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /新\s*建/ }));
    expect(screen.getByText('新建门店管理')).toBeInTheDocument();
    expect(screen.getByText('抽屉表单内容')).toBeInTheDocument();
  });
});
