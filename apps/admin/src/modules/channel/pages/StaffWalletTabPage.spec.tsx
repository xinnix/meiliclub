import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';

const mockTrpc = vi.hoisted(() => ({
  employee: {
    staffAccounts: { query: vi.fn() },
    staffPointsAccounts: { query: vi.fn() },
    staffPointsLedgers: { query: vi.fn() },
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

import { StaffWalletTabPage } from './StaffWalletTabPage';

beforeEach(() => {
  vi.clearAllMocks();
  mockTrpc.employee.staffAccounts.query.mockResolvedValue({
    items: [
      {
        id: 'sa_1',
        staffUserId: 1001,
        staffExtId: 1001,
        adminExtId: 501,
        name: '王店长',
        brandId: 1,
        brandName: '罗丽芬',
        dealerId: 2001,
        dealerName: '滨江旗舰店',
        isStore: true,
        scope: 'STORE',
        roles: ['STORE_MANAGER'],
        identities: [{ type: 'expert', extId: 8001 }],
        wecomUserid: 'wang_dz',
        wecomBound: true,
        isActive: true,
        lastSeenAt: '2026-12-22T09:00:00.000Z',
      },
      {
        id: 'sa_2',
        staffUserId: 1002,
        staffExtId: 1002,
        adminExtId: 502,
        name: '李美导',
        brandId: 1,
        brandName: '罗丽芬',
        dealerId: 3001,
        dealerName: '华东经销商',
        isStore: false,
        scope: 'DEALER',
        roles: ['GUIDE'],
        identities: [{ type: 'guide', extId: 9001 }],
        wecomUserid: null,
        wecomBound: false,
        isActive: true,
        lastSeenAt: '2026-12-20T09:00:00.000Z',
      },
    ],
    total: 2,
    page: 1,
    pageSize: 20,
    summary: {
      totalCount: 2,
      activeCount: 2,
      wecomBoundCount: 1,
      wecomUnboundActiveCount: 1,
    },
  });

  mockTrpc.employee.staffPointsAccounts.query.mockResolvedValue({
    items: [
      {
        id: 'spa_1',
        identityType: 'expert',
        identityExtId: 8001,
        brandId: 1,
        name: '陈美容师',
        balance: 260,
        totalEarned: 460,
        totalRevoked: 50,
        totalRedeemed: 150,
        totalDeducted: 200,
        ledgerCount: 5,
        updatedAt: '2026-12-22T10:00:00.000Z',
      },
    ],
    total: 1,
    page: 1,
    pageSize: 20,
  });

  mockTrpc.employee.staffPointsLedgers.query.mockResolvedValue({
    account: {
      id: 'spa_1',
      identityType: 'expert',
      identityExtId: 8001,
      brandId: 1,
      name: '陈美容师',
      balance: 260,
      totalEarned: 460,
      totalRevoked: 50,
      totalRedeemed: 150,
      totalDeducted: 200,
      ledgerCount: 5,
      updatedAt: '2026-12-22T10:00:00.000Z',
    },
    items: [
      {
        id: 'spl_1',
        accountId: 'spa_1',
        type: 'EARN',
        amount: 100,
        balanceAfter: 260,
        credentialId: 'cred_20261222_01',
        sourceType: 'CLAIM',
        sourceId: 'src_99',
        createdAt: '2026-12-22T09:30:00.000Z',
      },
    ],
    total: 1,
    page: 1,
    pageSize: 20,
  });
});

describe('StaffWalletTabPage（员工端账号状态与美容师积分钱包）', () => {
  it('展示员工端账号企微绑定高亮态，并可切换至美容师积分钱包查看流水抽屉', async () => {
    renderWithProviders(<StaffWalletTabPage />);

    expect(await screen.findByText('王店长')).toBeInTheDocument();
    expect(screen.getByText('已绑企微')).toBeInTheDocument();
    expect(screen.getByText('未绑企微 · 无法收通知')).toBeInTheDocument();

    fireEvent.click(screen.getByText('美容师积分钱包'));
    expect(await screen.findByText('陈美容师')).toBeInTheDocument();
    expect(screen.getByText('260 分')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '查看流水' }));
    expect(await screen.findByText(/cred_20261222_01/)).toBeInTheDocument();
    expect(screen.getByText('销售入账')).toBeInTheDocument();
  });
});
