import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';

const mockTrpc = vi.hoisted(() => ({
  channel: {
    binding: {
      getMany: { query: vi.fn() },
      getOne: { query: vi.fn() },
      history: { query: vi.fn() },
      rebind: { mutate: vi.fn() },
    },
    advisor: {
      listWithCustomers: { query: vi.fn() },
      customers: { query: vi.fn() },
    },
  },
  store: {
    getMany: { query: vi.fn() },
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mockTrpc,
}));

vi.mock('../../../shared/auth/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'admin_1', roles: [{ slug: 'super_admin' }], permissions: [] },
  }),
}));

const tableState = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
}));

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
  useCreate: () => ({ mutate: vi.fn(), mutation: {} }),
  useUpdate: () => ({ mutate: vi.fn(), mutation: {} }),
  useDelete: () => ({ mutate: vi.fn(), mutation: {} }),
  useDeleteMany: () => ({ mutate: vi.fn(), mutation: {} }),
  useInvalidate: () => vi.fn(),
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

import { ChannelBindingListPage } from './ChannelBindingListPage';

const ADVISOR_STAFF = {
  storeStaffId: 'st1',
  staffName: '美容师甲',
  storeName: '滨江店',
  employee: { id: 'e1', name: '甲', wecomUserid: 'wx_jia' },
  wecomPaired: true,
  customerCount: 2,
  storeCount: 1,
  lastAddedAt: null,
};

const ADVISOR_CUSTOMERS = {
  staff: {
    storeStaffId: 'st1',
    staffName: '美容师甲',
    storeName: '滨江店',
    employee: { id: 'e1', name: '甲', wecomUserid: 'wx_jia' },
    wecomPaired: true,
  },
  items: [
    {
      bindingId: 'ab1',
      userId: 'user_adv123456',
      nickname: null,
      username: 'wx_oIyFf7advuser',
      phone: null,
      contactNickname: '顾问企微名',
      contactPhone: '13977778888',
      boundAt: '2026-12-01T00:00:00.000Z',
      store: { id: 's1', name: '滨江店' },
      source: 'WECOM_ADD',
      ownerEmployeeId: 'e1',
      ownerName: '甲',
      ownerConsistent: true,
      ownerMismatch: false,
      lastActiveAt: null,
    },
    {
      bindingId: 'ab2',
      userId: 'user_adv999999',
      nickname: null,
      username: 'wx_oIyFf7advuser',
      phone: null,
      contactNickname: null,
      contactPhone: null,
      boundAt: '2026-12-02T00:00:00.000Z',
      store: { id: 's1', name: '滨江店' },
      source: 'WECOM_ADD',
      ownerEmployeeId: 'e1',
      ownerName: '甲',
      ownerConsistent: true,
      ownerMismatch: false,
      lastActiveAt: null,
    },
  ],
  total: 2,
  page: 1,
  pageSize: 20,
  totalPages: 1,
};

describe('ChannelBindingListPage 顾客展示回退', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tableState.rows = [
      {
        id: 'b1',
        source: 'WECOM_ADD',
        status: 'ACTIVE',
        createdAt: '2026-12-01T00:00:00.000Z',
        dealerExternalId: null,
        user: {
          id: 'user_abcdef123456',
          username: 'wx_oIyFf7abcdef',
          nickname: null,
          phone: null,
        },
        contactNickname: '企微小美',
        contactPhone: '13912345678',
        store: { id: 's1', name: '滨江店', status: 'ACTIVE' },
        storeStaff: { id: 'st1', name: '美容师甲', storeId: 's1' },
      },
      {
        id: 'b2',
        source: 'WECOM_ADD',
        status: 'ACTIVE',
        createdAt: '2026-12-02T00:00:00.000Z',
        dealerExternalId: null,
        user: {
          id: 'user_abcdef654321',
          username: 'wx_oIyFf7abcdef',
          nickname: null,
          phone: null,
        },
        contactNickname: null,
        contactPhone: null,
        store: { id: 's1', name: '滨江店', status: 'ACTIVE' },
        storeStaff: { id: 'st1', name: '美容师甲', storeId: 's1' },
      },
    ];
    mockTrpc.store.getMany.query.mockResolvedValue({ items: [] });
    mockTrpc.channel.advisor.listWithCustomers.query.mockResolvedValue({
      items: [ADVISOR_STAFF],
      total: 1,
      page: 1,
      pageSize: 200,
      totalPages: 1,
    });
    mockTrpc.channel.advisor.customers.query.mockResolvedValue(ADVISOR_CUSTOMERS);
  });

  it('普通绑定列表：Contact 回退 + wx_ 占位 username 不直接露出', async () => {
    renderWithProviders(<ChannelBindingListPage />);

    expect(await screen.findByText('企微小美')).toBeInTheDocument();
    expect(screen.getByText('13912345678')).toBeInTheDocument();
    expect(screen.getByText('微信顾客 · 654321')).toBeInTheDocument();
    expect(screen.queryByText('wx_oIyFf7abcdef')).not.toBeInTheDocument();
  });

  it('专属顾问下钻名单：Contact 回退 + wx_ 占位 username 不直接露出', async () => {
    renderWithProviders(<ChannelBindingListPage />);

    // 打开美容师下拉并选中
    const select = document.querySelector('.ant-select-selector')!;
    fireEvent.mouseDown(select);
    await waitFor(() => {
      expect(document.querySelector('.ant-select-item-option')).toBeTruthy();
    });
    fireEvent.click(document.querySelector('.ant-select-item-option')!);

    await waitFor(() =>
      expect(mockTrpc.channel.advisor.customers.query).toHaveBeenCalledWith(
        expect.objectContaining({ storeStaffId: 'st1' }),
      ),
    );
    expect(await screen.findByText('顾问企微名')).toBeInTheDocument();
    expect(screen.getByText('13977778888')).toBeInTheDocument();
    expect(screen.getByText('微信顾客 · 999999')).toBeInTheDocument();
    expect(screen.queryByText('wx_oIyFf7advuser')).not.toBeInTheDocument();
  });

  it('商品分享继承（REFERRAL_SHARE）与待加企微状态展示区分', async () => {
    tableState.rows = [
      {
        id: 'b-share',
        source: 'REFERRAL_SHARE',
        status: 'ACTIVE',
        staffWecomAdded: false,
        staffWecomAddedAt: null,
        createdAt: '2026-12-29T00:00:00.000Z',
        dealerExternalId: null,
        user: {
          id: 'user_share123456',
          username: 'wx_share',
          nickname: '分享新客',
          phone: '13800001111',
        },
        store: { id: 's1', name: '滨江店', status: 'ACTIVE' },
        storeStaff: { id: 'st1', name: '美容师甲', storeId: 's1' },
      },
    ];

    renderWithProviders(<ChannelBindingListPage />);

    expect(await screen.findByText('分享新客')).toBeInTheDocument();
    expect(screen.getByText('商品分享继承')).toBeInTheDocument();
    expect(screen.getByText('待加企微')).toBeInTheDocument();
  });
});
