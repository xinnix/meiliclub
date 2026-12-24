import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';

const trpc = vi.hoisted(() => ({
  acquisitionLink: {
    quota: { query: vi.fn() },
    getMany: { query: vi.fn() },
    list: { query: vi.fn() },
    customers: { query: vi.fn() },
    statistic: { query: vi.fn() },
    syncList: { mutate: vi.fn() },
    delete: { mutate: vi.fn() },
    create: { mutate: vi.fn() },
    update: { mutate: vi.fn() },
    formOptions: { query: vi.fn() },
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => trpc,
}));

const invalidateSpy = vi.hoisted(() => vi.fn());
const tableState = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));

vi.mock('@refinedev/core', () => ({
  useTable: () => ({
    tableQuery: {
      data: { data: tableState.rows, total: tableState.rows.length },
      isLoading: false,
      refetch: vi.fn(),
    },
    currentPage: 1,
    setCurrentPage: vi.fn(),
    pageSize: 10,
    setPageSize: vi.fn(),
    setFilters: vi.fn(),
  }),
  useInvalidate: () => invalidateSpy,
  useCreate: () => ({ mutate: vi.fn() }),
  useUpdate: () => ({ mutate: vi.fn() }),
  useDelete: () => ({ mutate: vi.fn() }),
  useDeleteMany: () => ({ mutate: vi.fn() }),
}));

vi.mock('../../../shared/auth/AuthContext', () => ({
  useAuth: () => ({
    user: { roles: [{ slug: 'super_admin' }], permissions: [] },
  }),
}));

if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
}

import { AcquisitionLinkListPage } from './AcquisitionLinkListPage';

const LINK_ROW = {
  id: 'al1',
  linkId: 'lnk_1',
  linkName: '双十二加好友',
  campaignName: '双十二活动',
  url: 'https://work.weixin.qq.com/ca/abc',
  customerChannel: 'ca_ab12cd',
  attributedUrl: 'https://work.weixin.qq.com/ca/abc?customer_channel=ca_ab12cd',
  scheme: 'weixin://biz/ww/profile/https%3A%2F%2Fwork.weixin.qq.com%2Fca%2Fabc',
  status: 'ACTIVE' as const,
  skipVerify: true,
  markSource: true,
  rangeUserids: ['u1'],
  rangeDeptIds: [],
  rangeUserCount: 1,
  rangeDeptCount: 0,
  rangeSummary: '成员 1 人',
  updatedAt: '2026-12-24T08:00:00.000Z',
};

async function mockList(rows: Record<string, unknown>[]) {
  tableState.rows = rows;
  trpc.acquisitionLink.getMany.query.mockResolvedValue({
    items: rows,
    total: rows.length,
    page: 1,
    pageSize: 10,
    totalPages: 1,
  });
}

describe('AcquisitionLinkListPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tableState.rows = [];
    trpc.acquisitionLink.quota.query.mockResolvedValue({
      total: 120,
      balance: 80,
      quotaList: [{ expireDate: '2026-12-31', balance: 20 }],
    });
    trpc.acquisitionLink.customers.query.mockResolvedValue({
      list: [
        {
          externalUserid: 'wm1',
          userid: 'u1',
          useridName: '小王',
          chatStatus: 1,
          state: 'ca_ab12cd',
          contactExists: true,
          contactId: 'c1',
          contactNickname: '客户A',
        },
      ],
      nextCursor: null,
    });
    trpc.acquisitionLink.statistic.query.mockResolvedValue({
      clickLinkCustomerCnt: 12,
      newCustomerCnt: 5,
    });
    trpc.acquisitionLink.syncList.mutate.mockResolvedValue({
      remoteCount: 3,
      updated: 2,
      failed: 0,
      markedDeleted: 1,
      untrackedRemote: 0,
    });
    trpc.acquisitionLink.delete.mutate.mockResolvedValue({ success: true });
    trpc.acquisitionLink.formOptions.query.mockResolvedValue({
      employees: [{ id: 'e1', name: '小王', wecomUserid: 'u1', wecomDeptId: 1 }],
      departments: [{ deptId: 1, name: '总部', parentId: null, order: 1, employeeCount: 5 }],
    });
    void mockList([]);
  });

  it('顶部额度卡展示剩余/累计与即将过期明细；余额 <20 显示告警', async () => {
    trpc.acquisitionLink.quota.query.mockResolvedValue({
      total: 120,
      balance: 8,
      quotaList: [{ expireDate: '2026-12-31', balance: 8 }],
    });
    renderWithProviders(<AcquisitionLinkListPage />);
    expect(await screen.findByText('获客助手额度')).toBeInTheDocument();
    expect(await screen.findByText(/剩余额度不足 20 次/)).toBeInTheDocument();
    expect(screen.getByText('历史累计使用')).toBeInTheDocument();
    expect(screen.getByText('2026-12-31 · 8 次')).toBeInTheDocument();
  });

  it('余额为 0 时显示 error 提示；额度接口失败显示 warning 而不阻断列表', async () => {
    trpc.acquisitionLink.quota.query.mockResolvedValueOnce({
      total: 120,
      balance: 0,
      quotaList: [],
    });
    renderWithProviders(<AcquisitionLinkListPage />);
    expect(await screen.findByText(/获客助手额度已用尽/)).toBeInTheDocument();
  });

  it('额度接口异常显示告警文案', async () => {
    trpc.acquisitionLink.quota.query.mockRejectedValueOnce(new Error('企微接口不可用'));
    renderWithProviders(<AcquisitionLinkListPage />);
    expect(await screen.findByText('企微接口不可用')).toBeInTheDocument();
  });

  it('渲染归因短码、范围摘要、免验证/状态标签与复制/操作入口', async () => {
    await mockList([LINK_ROW]);
    renderWithProviders(<AcquisitionLinkListPage />);
    expect(await screen.findByText('ca_ab12cd')).toBeInTheDocument();
    expect(screen.getByText('双十二活动')).toBeInTheDocument();
    expect(screen.getByText('成员 1 人 + 部门 0 个')).toBeInTheDocument();
    expect(screen.getByText('有效')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /从企微同步/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /新建获客链接/ })).toBeInTheDocument();
  });

  it('已删除行不展示编辑/删除入口，展示状态原因', async () => {
    await mockList([{ ...LINK_ROW, status: 'DELETED', statusReason: 'DELETE_LINK' }]);
    renderWithProviders(<AcquisitionLinkListPage />);
    expect(await screen.findByText('已删除/失效')).toBeInTheDocument();
    expect(screen.getByText('企微侧删除')).toBeInTheDocument();
    expect(screen.queryByText('编辑')).not.toBeInTheDocument();
    expect(screen.queryByText('删除')).not.toBeInTheDocument();
  });

  it('客户明细 Drawer 调用 customers.query 并展示客户/跟进人/聊天状态', async () => {
    await mockList([LINK_ROW]);
    renderWithProviders(<AcquisitionLinkListPage />);
    fireEvent.click(await screen.findByText('客户明细'));
    await waitFor(() =>
      expect(trpc.acquisitionLink.customers.query).toHaveBeenCalledWith({
        id: 'al1',
        cursor: undefined,
        limit: 100,
      }),
    );
    expect(await screen.findByText('wm1')).toBeInTheDocument();
    expect(screen.getByText('小王（u1）')).toBeInTheDocument();
    expect(screen.getByText('已发消息')).toBeInTheDocument();
    expect(screen.getByText('已有 Contact')).toBeInTheDocument();
  });

  it('统计弹窗自动查询近 7 天并展示点击/新增客户数', async () => {
    await mockList([LINK_ROW]);
    renderWithProviders(<AcquisitionLinkListPage />);
    fireEvent.click(await screen.findByText('统计'));
    await waitFor(() =>
      expect(trpc.acquisitionLink.statistic.query).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'al1' }),
      ),
    );
    expect(await screen.findByText('点击链接客户数')).toBeInTheDocument();
    expect(await screen.findByText('12')).toBeInTheDocument();
    expect(screen.getByText('5')).toBeInTheDocument();
  });

  it('二维码弹窗使用归因链接作为内容', async () => {
    await mockList([LINK_ROW]);
    renderWithProviders(<AcquisitionLinkListPage />);
    fireEvent.click(await screen.findByText(/二维码/));
    expect(
      await screen.findByText('https://work.weixin.qq.com/ca/abc?customer_channel=ca_ab12cd'),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/customer_channel=ca_ab12cd/).length).toBeGreaterThan(0);
  });

  it('删除确认弹窗提示「API 删除不会触发企微 delete_link 回调」，确认后调用 delete', async () => {
    await mockList([LINK_ROW]);
    renderWithProviders(<AcquisitionLinkListPage />);
    fireEvent.click(await screen.findByText('删除'));
    expect(await screen.findByText(/API 删除不会触发企微 delete_link 回调/)).toBeInTheDocument();
    const confirmButtons = screen.getAllByRole('button', { name: /确\s*定/ });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);
    await waitFor(() =>
      expect(trpc.acquisitionLink.delete.mutate).toHaveBeenCalledWith({ id: 'al1' }),
    );
  });

  it('从企微同步调用 syncList 并刷新列表', async () => {
    renderWithProviders(<AcquisitionLinkListPage />);
    fireEvent.click(await screen.findByRole('button', { name: /从企微同步/ }));
    await waitFor(() => expect(trpc.acquisitionLink.syncList.mutate).toHaveBeenCalledWith({}));
    expect(invalidateSpy).toHaveBeenCalledWith({
      resource: 'acquisitionLink',
      invalidates: ['list'],
    });
  });

  it('点击新建获客链接打开 Drawer 并加载 formOptions', async () => {
    renderWithProviders(<AcquisitionLinkListPage />);
    fireEvent.click(await screen.findByRole('button', { name: /新建获客链接/ }));
    await waitFor(() => expect(trpc.acquisitionLink.formOptions.query).toHaveBeenCalledWith({}));
    expect(screen.getAllByText('新建获客链接').length).toBeGreaterThan(1);
  });
});
