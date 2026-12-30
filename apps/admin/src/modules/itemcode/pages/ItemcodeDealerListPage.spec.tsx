import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';

const mockTrpc = vi.hoisted(() => ({
  merchant: {
    ownerMerchant: { query: vi.fn() },
    bindExisting: { mutate: vi.fn() },
  },
  settlement: {
    getProfitSharingEngineStatus: { query: vi.fn() },
  },
}));

const authState = vi.hoisted(() => ({
  user: { roles: [{ slug: 'super_admin' }], permissions: [] as string[] } as {
    roles: { slug: string }[];
    permissions: string[];
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mockTrpc,
}));

vi.mock('../../../shared/auth/AuthContext', () => ({
  useAuth: () => ({ user: authState.user }),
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

import { ItemcodeDealerListPage } from './ItemcodeDealerListPage';

const DEALER_RECORD = {
  id: 'dealer_row_1',
  externalId: 501,
  dealerCode: 'DLR-501',
  name: '厦门经销商',
  level: '地区',
  parentExternalId: 1,
  phone: '13800001111',
  contact: '王总',
  province: '福建省',
  city: '厦门市',
  district: '思明区',
  isActive: true,
  sourceUpdatedAt: '2026-12-20T02:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-12-20T02:00:00.000Z',
};

const MERCHANT = {
  id: 'm-1',
  ownerType: 'DEALER',
  merchantShortname: '厦门经销',
  merchantFullName: '厦门经销商有限公司',
  subMchid: '1900000901',
  applyState: 'FINISH',
  signState: 'SIGNED',
  profitSharingStatus: 'RECEIVER_ADDED',
  brandStoreJoined: false,
  isDirectOperated: false,
  bindSource: 'MANUAL_BIND',
  updatedAt: '2026-12-20T02:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  tableState.rows = [DEALER_RECORD];
  authState.user = { roles: [], permissions: ['merchant:manage'] };
  mockTrpc.merchant.bindExisting.mutate.mockResolvedValue({ id: 'm-1' });
  mockTrpc.settlement.getProfitSharingEngineStatus.query.mockResolvedValue({
    brandSharingEnabled: false,
  });
});

function openDealerDetail() {
  renderWithProviders(<ItemcodeDealerListPage />);
  fireEvent.click(screen.getByRole('button', { name: '详情' }));
  return screen.findByText('经销商详情');
}

describe('ItemcodeDealerListPage 经销商详情 · 微信支付特约商户', () => {
  it('本地无该经销商档案：提示无法绑定并禁用绑定按钮', async () => {
    mockTrpc.merchant.ownerMerchant.query.mockResolvedValue(null);
    await openDealerDetail();

    expect(await screen.findByText('本地尚无该经销商档案，无法绑定特约商户')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '绑定已有特约商户' })).toBeDisabled();
    expect(mockTrpc.merchant.ownerMerchant.query).toHaveBeenCalledWith({
      ownerType: 'DEALER',
      dealerExternalId: 501,
    });
  });

  it('本地经销商未绑定商户：空态 + 绑定按钮，提交 DEALER payload 并刷新查询', async () => {
    mockTrpc.merchant.ownerMerchant.query.mockResolvedValue({
      dealerId: 'dealer-1',
      merchant: null,
    });
    await openDealerDetail();

    expect(await screen.findByText('该经销商尚未绑定特约商户')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '绑定已有特约商户' }));

    expect(await screen.findByText(/绑定主体：经销商 · 厦门经销商/)).toBeInTheDocument();
    expect(screen.queryByText(/标记为品牌直营店/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('已有特约商户号（纯数字）'), {
      target: { value: '1900000901' },
    });
    fireEvent.change(screen.getByPlaceholderText(/商户全称/), {
      target: { value: '厦门经销商有限公司' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));

    await waitFor(() =>
      expect(mockTrpc.merchant.bindExisting.mutate).toHaveBeenCalledWith({
        ownerType: 'DEALER',
        isDirectOperated: false,
        merchantFullName: '厦门经销商有限公司',
        merchantShortname: undefined,
        dealerId: 'dealer-1',
        subMchid: '1900000901',
      }),
    );
  });

  it('已有商户：展示特约商户号/全称/简称/手工绑定来源/分账接收方状态，并可修改绑定', async () => {
    mockTrpc.merchant.ownerMerchant.query.mockResolvedValue({
      dealerId: 'dealer-1',
      merchant: MERCHANT,
    });
    await openDealerDetail();

    expect(await screen.findByText('1900000901')).toBeInTheDocument();
    expect(screen.getByText('厦门经销商有限公司')).toBeInTheDocument();
    expect(screen.getByText('厦门经销')).toBeInTheDocument();
    expect(screen.getByText('手工绑定')).toBeInTheDocument();
    expect(screen.getByText('已配置接收方')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '修改商户绑定' })).toBeInTheDocument();
  });

  it('无 merchant:manage 权限：不展示绑定/修改按钮', async () => {
    authState.user = { roles: [], permissions: [] };
    mockTrpc.merchant.ownerMerchant.query.mockResolvedValue({
      dealerId: 'dealer-1',
      merchant: MERCHANT,
    });
    await openDealerDetail();

    expect(await screen.findByText('1900000901')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /修改商户绑定|绑定已有特约商户/ }),
    ).not.toBeInTheDocument();
  });
});
