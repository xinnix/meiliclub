import { type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithAntd } from '../../../test/render';

const mockTrpc = vi.hoisted(() => ({
  product: {
    getMany: { query: vi.fn() },
    getOne: { query: vi.fn() },
  },
  settlement: {
    getCap: { query: vi.fn() },
    listRules: { query: vi.fn() },
    createRule: { mutate: vi.fn() },
    updateRule: { mutate: vi.fn() },
    toggleRule: { mutate: vi.fn() },
    listLedgers: { query: vi.fn() },
    getLedger: { query: vi.fn() },
    exportLedgers: { query: vi.fn() },
    backfillCompletedOrders: { mutate: vi.fn() },
    generateStatements: { mutate: vi.fn() },
    listStatements: { query: vi.fn() },
    getStatementDetail: { query: vi.fn() },
    settleStatement: { mutate: vi.fn() },
    exportStatements: { query: vi.fn() },
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mockTrpc,
}));

vi.mock('../../../shared/components/PermissionGuard', () => ({
  PermissionGuard: ({ children }: { children: ReactNode }) => <>{children}</>,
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

import { RuleListPage } from './RuleListPage';
import { LedgerListPage } from './LedgerListPage';
import { StatementListPage } from './StatementListPage';

const RULE = {
  id: 'r1',
  scope: 'DEFAULT' as const,
  category: null,
  productId: null,
  dealerRateBps: 1250,
  storeRateBps: 500,
  beauticianRateBps: 300,
  brandRateBps: 200,
  enabled: true,
  effectiveFrom: null,
  effectiveTo: null,
  createdById: null,
  updatedById: null,
  createdAt: '2026-12-16T02:00:00.000Z',
  updatedAt: '2026-12-16T02:00:00.000Z',
};

const LEDGER = {
  id: 'l1',
  orderId: 'o1',
  orderNo: 'ORD20261216001',
  source: 'MINIAPP' as const,
  payeeType: 'BRAND' as const,
  calcBaseFen: 100000,
  dealerRateBps: 1250,
  dealerAmountFen: 12500,
  storeRateBps: 500,
  storeAmountFen: 5000,
  beauticianRateBps: 300,
  beauticianAmountFen: 3000,
  beauticianExternalId: 301,
  brandAmountFen: 79500,
  dealerExternalId: 88,
  storeExternalId: 9,
  storeId: 'store-1',
  dealerId: null,
  dealerMerchantId: null,
  storeMerchantId: null,
  status: 'PENDING' as const,
  settledAt: null,
  settledBy: null,
  settleNote: null,
  ruleSnapshot: {
    unattributed: false,
    storeCoupon: false,
    payeeType: 'BRAND' as const,
    capBps: 5000,
    rule: {
      id: 'r1',
      scope: 'DEFAULT' as const,
      category: null,
      productId: null,
      dealerRateBps: 1250,
      storeRateBps: 500,
      beauticianRateBps: 300,
      brandRateBps: 200,
    },
    computedAt: '2026-12-16T03:00:00.000Z',
  },
  recordedAt: '2026-12-16T03:00:00.000Z',
  updatedAt: '2026-12-16T03:00:00.000Z',
};

const STATEMENT = {
  id: 's1',
  beneficiaryType: 'DEALER' as const,
  beneficiaryKey: '88',
  beneficiaryName: '华东经销商',
  periodStart: '2026-12-01T00:00:00.000Z',
  periodEnd: '2027-01-01T00:00:00.000Z',
  orderCount: 1,
  totalBaseFen: 100000,
  totalAmountFen: 12500,
  status: 'PENDING' as const,
  settledAt: null,
  settledBy: null,
  settleNote: null,
  createdAt: '2026-12-16T04:00:00.000Z',
  updatedAt: '2026-12-16T04:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  mockTrpc.settlement.getCap.query.mockResolvedValue({ capBps: 5000 });
  mockTrpc.settlement.listRules.query.mockResolvedValue({ items: [RULE], capBps: 5000 });
  mockTrpc.settlement.toggleRule.mutate.mockResolvedValue({ ...RULE, enabled: false });
  mockTrpc.settlement.listLedgers.query.mockResolvedValue({
    items: [LEDGER],
    total: 1,
    page: 1,
    pageSize: 20,
    totalPages: 1,
    sums: {
      totalCalcBaseFen: 100000,
      totalDealerAmountFen: 12500,
      totalStoreAmountFen: 5000,
      totalBeauticianAmountFen: 3000,
      totalBrandAmountFen: 79500,
      pendingCount: 1,
    },
  });
  mockTrpc.settlement.backfillCompletedOrders.mutate.mockResolvedValue({
    scanned: 5,
    recorded: 3,
    skipped: 2,
    failed: 0,
    capBlocked: 0,
  });
  mockTrpc.settlement.listStatements.query.mockResolvedValue({
    items: [STATEMENT],
    total: 1,
    page: 1,
    pageSize: 20,
    totalPages: 1,
  });
  mockTrpc.settlement.getStatementDetail.query.mockResolvedValue({
    statement: STATEMENT,
    items: [LEDGER],
  });
  mockTrpc.settlement.settleStatement.mutate.mockResolvedValue({
    statement: { ...STATEMENT, status: 'SETTLED_OFFLINE' },
    settledCount: 1,
  });
  mockTrpc.product.getMany.query.mockResolvedValue({ items: [] });
  mockTrpc.product.getOne.query.mockResolvedValue(null);
});

describe('分账规则页', () => {
  it('展示上限与规则四列比例（% / bps），启停开关调用 toggleRule', async () => {
    renderWithAntd(<RuleListPage />);
    expect(await screen.findByText(/当前分账上限：50%/)).toBeInTheDocument();
    expect(await screen.findByText('12.5%')).toBeInTheDocument();
    expect(screen.getByText('1250 bps')).toBeInTheDocument();
    expect(screen.getByText('5%')).toBeInTheDocument();
    expect(screen.getByText('3%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch'));
    await waitFor(() =>
      expect(mockTrpc.settlement.toggleRule.mutate).toHaveBeenCalledWith({
        id: 'r1',
        enabled: false,
      }),
    );
  });

  it('展示一条规则覆盖各级比例的新口径文案', async () => {
    renderWithAntd(<RuleListPage />);
    expect(
      await screen.findAllByText(/一条规则覆盖各级比例：四列各自 ≤ min\(上限, 50%\)/),
    ).toBeTruthy();
  });

  it('新增规则：无受益方单选，提交四列比例 bps（默认 0）', async () => {
    mockTrpc.settlement.createRule.mutate.mockResolvedValue({ ...RULE, id: 'r-new' });
    renderWithAntd(<RuleListPage />);
    await screen.findByText('12.5%');
    fireEvent.click(screen.getByRole('button', { name: '新增规则' }));
    await screen.findByText('各级比例（%），单级上限 50%（5000 bps）；不分的一级填 0');
    expect(screen.queryByLabelText('受益方')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() =>
      expect(mockTrpc.settlement.createRule.mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          scope: 'DEFAULT',
          dealerRateBps: 0,
          storeRateBps: 0,
          beauticianRateBps: 0,
          brandRateBps: 0,
        }),
      ),
    );
  });

  it('列表一行展示四列比例且不阻断合计 ≤100% 的保存', async () => {
    const rules = [
      {
        ...RULE,
        id: 'r-multi',
        dealerRateBps: 3000,
        storeRateBps: 2000,
        beauticianRateBps: 1000,
        brandRateBps: 2000,
      },
    ];
    mockTrpc.settlement.listRules.query.mockResolvedValue({ items: rules, capBps: 5000 });
    mockTrpc.settlement.createRule.mutate.mockResolvedValue({ ...RULE, id: 'r-new' });
    renderWithAntd(<RuleListPage />);
    expect(await screen.findByText('30%')).toBeInTheDocument();
    expect(screen.getAllByText('20%').length).toBe(2);
    expect(screen.getByText('10%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '新增规则' }));
    await screen.findByText('各级比例（%），单级上限 50%（5000 bps）；不分的一级填 0');
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() =>
      expect(mockTrpc.settlement.createRule.mutate).toHaveBeenCalledWith(
        expect.objectContaining({ dealerRateBps: 0, beauticianRateBps: 0 }),
      ),
    );
    expect(screen.queryByText(/超过上限/)).not.toBeInTheDocument();
  });
});

describe('记账流水页', () => {
  it('渲染汇总卡片与流水行，历史已完单补记二次确认后调用并提示条数', async () => {
    renderWithAntd(<LedgerListPage />);
    expect(await screen.findByText('ORD20261216001')).toBeInTheDocument();
    // 汇总卡片 + 表格行都展示算账基数
    expect(screen.getAllByText('¥1,000.00').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('待结算笔数')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '历史已完单补记' }));
    const confirmBtn = await screen.findByRole('button', { name: '开始补记' });
    fireEvent.click(confirmBtn);
    await waitFor(() =>
      expect(mockTrpc.settlement.backfillCompletedOrders.mutate).toHaveBeenCalled(),
    );
    expect(await screen.findByText(/补记完成：扫描 5 单，补记 3 笔/)).toBeInTheDocument();
  });

  it('详情展示规则快照可读字段', async () => {
    mockTrpc.settlement.getLedger.query.mockResolvedValue(LEDGER);
    renderWithAntd(<LedgerListPage />);
    await screen.findByText('ORD20261216001');
    fireEvent.click(screen.getByRole('button', { name: '详情' }));
    expect(await screen.findByText(/规则快照/)).toBeInTheDocument();
    await waitFor(() =>
      expect(mockTrpc.settlement.getLedger.query).toHaveBeenCalledWith({ id: 'l1' }),
    );
  });

  it('流水展示收款方式标签，筛选 payeeType=STORE 传参查询', async () => {
    const storeLedger = { ...LEDGER, id: 'l2', payeeType: 'STORE' as const };
    mockTrpc.settlement.listLedgers.query.mockResolvedValue({
      items: [storeLedger],
      total: 1,
      page: 1,
      pageSize: 20,
      totalPages: 1,
      sums: {
        totalCalcBaseFen: 100000,
        totalDealerAmountFen: 12500,
        totalStoreAmountFen: 5000,
        totalBeauticianAmountFen: 3000,
        totalBrandAmountFen: 79500,
        pendingCount: 1,
      },
    });
    renderWithAntd(<LedgerListPage />);
    expect(await screen.findByText('门店收款')).toBeInTheDocument();

    const filterSelect = screen.getAllByText('收款方式').find((el) => el.closest('.ant-select'))!;
    fireEvent.mouseDown(filterSelect);
    fireEvent.click(await screen.findByTitle('门店收款'));
    fireEvent.click(screen.getByRole('button', { name: /查\s*询/ }));
    await waitFor(() =>
      expect(mockTrpc.settlement.listLedgers.query).toHaveBeenCalledWith(
        expect.objectContaining({ payeeType: 'STORE' }),
      ),
    );
  });
});

describe('对账单页', () => {
  it('线下结算登记填备注后调用 settleStatement 并提示批量笔数', async () => {
    renderWithAntd(<StatementListPage />);
    expect(await screen.findByText('华东经销商')).toBeInTheDocument();
    expect(screen.getAllByText('¥125.00').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: '线下结算登记' }));
    expect(await screen.findByText(/批量置为「线下已结算」/)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/银行转账回单/), {
      target: { value: '银行转账 #123' },
    });
    fireEvent.click(screen.getByRole('button', { name: '确认登记' }));
    await waitFor(() =>
      expect(mockTrpc.settlement.settleStatement.mutate).toHaveBeenCalledWith({
        statementId: 's1',
        settleNote: '银行转账 #123',
      }),
    );
    expect(await screen.findByText(/批量置已结算 1 笔流水/)).toBeInTheDocument();
  });

  it('详情抽屉展示周期内订单级流水明细', async () => {
    renderWithAntd(<StatementListPage />);
    await screen.findByText('华东经销商');
    fireEvent.click(screen.getByRole('button', { name: '详情' }));
    await waitFor(() =>
      expect(mockTrpc.settlement.getStatementDetail.query).toHaveBeenCalledWith({ id: 's1' }),
    );
    expect(await screen.findByText('周期内订单级流水明细')).toBeInTheDocument();
    expect(await screen.findByText('ORD20261216001')).toBeInTheDocument();
  });
});
