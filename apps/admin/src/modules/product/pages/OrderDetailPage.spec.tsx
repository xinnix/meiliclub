import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '../../../test/render';

const mockUseOne = vi.hoisted(() => vi.fn());

vi.mock('@refinedev/core', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@refinedev/core');
  return {
    ...actual,
    useOne: () => mockUseOne(),
    useUpdate: () => ({ mutate: vi.fn() }),
    useInvalidate: () => vi.fn(),
  };
});

// antd Table 依赖 ResizeObserver（jsdom 未内置）
if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
}

import { OrderDetailPage } from './OrderDetailPage';

const BASE_ORDER = {
  id: 'o1',
  orderNo: 'ORD20261225001',
  status: 'COMPLETED',
  source: 'MINIAPP',
  quantity: 1,
  totalAmountFen: 100000,
  pointsCost: 0,
  contact: { nickname: '林小美' },
  createdAt: '2026-12-25T01:00:00.000Z',
  paidAt: '2026-12-25T01:01:00.000Z',
  items: [],
};

const LEDGER = {
  id: 'l1',
  orderId: 'o1',
  orderNo: 'ORD20261225001',
  status: 'PENDING',
  payeeType: 'BRAND',
  calcBaseFen: 100000,
  dealerRateBps: 1250,
  dealerAmountFen: 12500,
  storeRateBps: 500,
  storeAmountFen: 5000,
  beauticianRateBps: 300,
  beauticianAmountFen: 3000,
  brandAmountFen: 79500,
  recordedAt: '2026-12-25T02:00:00.000Z',
  ruleSnapshot: {
    unattributed: false,
    storeCoupon: false,
    payeeType: 'BRAND',
    capBps: 5000,
    rule: { id: 'rule_1', scope: 'DEFAULT' },
  },
};

function mockOrder(order: Record<string, unknown>) {
  mockUseOne.mockReturnValue({
    query: {
      data: { data: order },
      isLoading: false,
      refetch: vi.fn(),
    },
  });
}

function renderOrderDetail() {
  return renderWithProviders(
    <Routes>
      <Route path="/orders/:id" element={<OrderDetailPage />} />
      <Route path="/settlement/ledgers" element={<div>记账流水列表页</div>} />
    </Routes>,
    { route: '/orders/o1' },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('OrderDetailPage 分账信息卡片', () => {
  it('有流水时展示状态、计算基数、收款方式、四级比例金额、规则与流水入口', () => {
    mockOrder({ ...BASE_ORDER, profitSharing: { ledger: LEDGER } });
    renderOrderDetail();

    expect(screen.getByText('分账信息')).toBeInTheDocument();
    expect(screen.getByText('待结算')).toBeInTheDocument();
    // 算账基数与可分配基数（fee=0 老流水同值）
    expect(screen.getAllByText('¥1,000.00').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('手续费')).toBeInTheDocument();
    expect(screen.getByText('可分配基数')).toBeInTheDocument();
    expect(screen.getByText('品牌收款')).toBeInTheDocument();
    expect(screen.getByText('rule_1')).toBeInTheDocument();

    expect(screen.getByText('12.5%')).toBeInTheDocument();
    expect(screen.getByText('¥125.00')).toBeInTheDocument();
    expect(screen.getByText('5%')).toBeInTheDocument();
    expect(screen.getByText('¥50.00')).toBeInTheDocument();
    expect(screen.getByText('3%')).toBeInTheDocument();
    expect(screen.getByText('¥30.00')).toBeInTheDocument();
    expect(screen.getByText('¥795.00')).toBeInTheDocument();

    fireEvent.click(screen.getByText('查看分账流水'));
    expect(screen.getByText('记账流水列表页')).toBeInTheDocument();
  });

  it('有手续费流水时拆解展示算账基数 → 手续费（费率%）→ 可分配基数', () => {
    mockOrder({
      ...BASE_ORDER,
      profitSharing: {
        ledger: {
          ...LEDGER,
          feeRateBps: 60,
          feeAmountFen: 600,
          distributableBaseFen: 99400,
        },
      },
    });
    renderOrderDetail();

    expect(screen.getByText('¥1,000.00')).toBeInTheDocument();
    expect(screen.getByText(/¥6\.00（费率 0\.6%，60 bps）/)).toBeInTheDocument();
    expect(screen.getByText('¥994.00')).toBeInTheDocument();
  });

  it('无流水且订单已完成：提示该订单未记账', () => {
    mockOrder({ ...BASE_ORDER, status: 'COMPLETED', profitSharing: { ledger: null } });
    renderOrderDetail();

    expect(screen.getByText('分账信息')).toBeInTheDocument();
    expect(screen.getByText('该订单未记账')).toBeInTheDocument();
  });

  it('无流水且订单未完成：提示订单完成后自动记账', () => {
    mockOrder({ ...BASE_ORDER, status: 'PAID', profitSharing: { ledger: null } });
    renderOrderDetail();

    expect(screen.getByText('分账信息')).toBeInTheDocument();
    expect(screen.getByText('订单完成后自动记账')).toBeInTheDocument();
  });

  it('后端未返回 profitSharing（无权限）：不渲染分账信息卡片', () => {
    mockOrder(BASE_ORDER);
    renderOrderDetail();

    expect(screen.getByText('订单 ORD20261225001')).toBeInTheDocument();
    expect(screen.queryByText('分账信息')).not.toBeInTheDocument();
  });
});
