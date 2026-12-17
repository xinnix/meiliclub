import { type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithAntd } from '../../../test/render';
import { PROFIT_SHARING_DISABLED_HINT } from '../constants';

const mockTrpc = vi.hoisted(() => ({
  settlement: {
    getProfitSharingEngineStatus: { query: vi.fn() },
    listProfitSharingOrders: { query: vi.fn() },
    getProfitSharingOrder: { query: vi.fn() },
    runProfitSharingScan: { mutate: vi.fn() },
    queryProfitSharingOrder: { mutate: vi.fn() },
    retryProfitSharingOrder: { mutate: vi.fn() },
    listProfitSharingReturns: { query: vi.fn() },
    createProfitSharingReturn: { mutate: vi.fn() },
    queryProfitSharingReturn: { mutate: vi.fn() },
    listProfitSharingBills: { query: vi.fn() },
    runProfitSharingBillCheck: { mutate: vi.fn() },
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

import { ProfitSharingOrderListPage } from './ProfitSharingOrderListPage';
import { ProfitSharingReturnListPage } from './ProfitSharingReturnListPage';
import { ProfitSharingBillListPage } from './ProfitSharingBillListPage';

const ENGINE = {
  enabled: true,
  wxPayMode: 'partner',
  partnerMode: true,
  effectiveEnabled: true,
  afterSaleDays: 7,
  maxRetry: 3,
  billEnabled: false,
  partnerClientReady: true,
};

const ORDER = {
  id: 'po1',
  orderId: 'o1',
  orderNo: 'ORD20261216002',
  outOrderNo: 'PS20261216002',
  transactionId: '4200000000001',
  brandMchid: '1900000109',
  payeeSubMchid: '1900000109',
  spMchid: '1900000100',
  amountFen: 100000,
  receivers: [
    {
      type: 'MERCHANT_ID',
      account: '1900000201',
      name: '华东经销商',
      amountFen: 12500,
      description: '经销商分账',
      beneficiary: 'DEALER' as const,
    },
    {
      type: 'MERCHANT_ID',
      account: '1900000202',
      name: '静安门店',
      amountFen: 5000,
      description: '门店分账',
      beneficiary: 'STORE' as const,
    },
  ],
  status: 'FINISHED' as const,
  completedAt: '2026-12-16T04:00:00.000Z',
  lastQueriedAt: null,
  retryCount: 1,
  lastErrorCode: null,
  lastErrorMsg: null,
  rawResponse: { order_id: '5000000001', out_order_no: 'PS20261216002' },
  recordedAt: '2026-12-16T03:00:00.000Z',
};

/** 门店独立收款单：payeeSubMchid 为门店特约商户号，接收方含品牌退款 */
const STORE_PAYEE_ORDER = {
  ...ORDER,
  id: 'po3',
  orderId: 'o3',
  orderNo: 'ORD20261216009',
  outOrderNo: 'PS20261216009',
  payeeSubMchid: '1900000888',
  receivers: [
    {
      type: 'MERCHANT_ID',
      account: '1900000109',
      name: '品牌子公司',
      amountFen: 55000,
      description: '品牌应得',
      beneficiary: 'BRAND' as const,
    },
    {
      type: 'MERCHANT_ID',
      account: '1900000201',
      name: '华东经销商',
      amountFen: 45000,
      description: '经销商分账',
      beneficiary: 'DEALER' as const,
    },
  ],
};

/** 存量单：payeeSubMchid 为空，展示回落品牌主商户号 */
const LEGACY_BRAND_ORDER = {
  ...ORDER,
  id: 'po4',
  orderId: 'o4',
  orderNo: 'ORD20261216010',
  outOrderNo: 'PS20261216010',
  payeeSubMchid: null,
};

const FAILED_ORDER = {
  ...ORDER,
  id: 'po2',
  orderNo: 'ORD20261216003',
  outOrderNo: 'PS20261216003',
  status: 'FAILED' as const,
  completedAt: null,
  lastErrorCode: 'RECEIVER_MCHID_MISSING',
  lastErrorMsg: '接收方商户号缺失',
  rawResponse: null,
};

const RETURN = {
  id: 'pr1',
  outReturnNo: 'PR20261216002',
  profitSharingOrderId: 'po1',
  outOrderNo: 'PS20261216002',
  orderId: 'o1',
  receiverAccount: '1900000201',
  receiverName: '华东经销商',
  beneficiary: 'DEALER' as const,
  amountFen: 5000,
  description: '售后退款回退',
  status: 'SUCCESS' as const,
  returnOrderNo: '5000000009',
  failReason: null,
  rawResponse: { return_order_id: '5000000009' },
  createdAt: '2026-12-16T05:00:00.000Z',
  updatedAt: '2026-12-16T05:10:00.000Z',
};

const BRAND_RETURN = {
  ...RETURN,
  id: 'pr-brand',
  outReturnNo: 'PR20261216003',
  receiverAccount: '1900000109',
  receiverName: '品牌子公司',
  beneficiary: 'BRAND' as const,
  amountFen: 1200,
};

const BILL = {
  id: 'pb1',
  billDate: '2026-12-15',
  billType: 'PROFIT_SHARING',
  status: 'CHECKED' as const,
  downloadUrl: 'https://example.com/profitsharing-bill.gz',
  sha256: 'abcdef1234567890abcdef1234567890abcdef12',
  summary: {
    billDate: '2026-12-15',
    local: { finishedCount: 1, receiverAmountFen: 17500, orderAmountFen: 100000 },
    bill: { parsed: true, detailCount: 1, amountFen: 17500, parseError: null },
    differences: [],
  },
  appliedAt: '2026-12-16T02:30:00.000Z',
  downloadedAt: '2026-12-16T02:31:00.000Z',
  checkedAt: '2026-12-16T02:31:05.000Z',
  error: null,
  createdAt: '2026-12-16T02:30:00.000Z',
  updatedAt: '2026-12-16T02:31:05.000Z',
};

const paged = (items: unknown[]) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 20,
  totalPages: 1,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockTrpc.settlement.getProfitSharingEngineStatus.query.mockResolvedValue(ENGINE);
  mockTrpc.settlement.listProfitSharingOrders.query.mockResolvedValue(paged([ORDER]));
  mockTrpc.settlement.getProfitSharingOrder.query.mockResolvedValue(ORDER);
  mockTrpc.settlement.runProfitSharingScan.mutate.mockResolvedValue({
    skipped: false,
    scanned: 2,
    requested: 1,
    unfrozen: 0,
    failed: 0,
    polledOrders: 1,
    polledReturns: 0,
    retried: 0,
    refundReturns: 0,
  });
  mockTrpc.settlement.queryProfitSharingOrder.mutate.mockResolvedValue(ORDER);
  mockTrpc.settlement.retryProfitSharingOrder.mutate.mockResolvedValue(FAILED_ORDER);
  mockTrpc.settlement.listProfitSharingReturns.query.mockResolvedValue(paged([RETURN]));
  mockTrpc.settlement.queryProfitSharingReturn.mutate.mockResolvedValue(RETURN);
  mockTrpc.settlement.createProfitSharingReturn.mutate.mockResolvedValue(RETURN);
  mockTrpc.settlement.listProfitSharingBills.query.mockResolvedValue(paged([BILL]));
  mockTrpc.settlement.runProfitSharingBillCheck.mutate.mockResolvedValue({
    ...BILL,
    summary: BILL.summary,
  });
});

describe('分账执行记录页', () => {
  it('展示引擎状态与执行记录，立即扫描二次确认后汇总条数', async () => {
    renderWithAntd(<ProfitSharingOrderListPage />);
    expect(await screen.findByText('真实分账已启用')).toBeInTheDocument();
    expect(await screen.findByText('ORD20261216002')).toBeInTheDocument();
    expect(screen.getByText('经销商 ¥125.00')).toBeInTheDocument();
    expect(screen.getByText('门店 ¥50.00')).toBeInTheDocument();
    expect(screen.getByText('分账完成')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '立即扫描' }));
    fireEvent.click(await screen.findByRole('button', { name: '开始扫描' }));
    await waitFor(() => expect(mockTrpc.settlement.runProfitSharingScan.mutate).toHaveBeenCalled());
    expect(
      await screen.findByText(/扫描 2 单：发起 1 笔、解冻 0 笔、失败 0 笔/),
    ).toBeInTheDocument();
  });

  it('详情展示接收方明细与原始响应；手动查单调用查单端点', async () => {
    renderWithAntd(<ProfitSharingOrderListPage />);
    await screen.findByText('ORD20261216002');
    fireEvent.click(screen.getByRole('button', { name: '详情' }));
    await waitFor(() =>
      expect(mockTrpc.settlement.getProfitSharingOrder.query).toHaveBeenCalledWith({
        id: 'po1',
      }),
    );
    expect(await screen.findByText('接收方明细')).toBeInTheDocument();
    expect(await screen.findByText('1900000201')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '手动查单' }));
    await waitFor(() =>
      expect(mockTrpc.settlement.queryProfitSharingOrder.mutate).toHaveBeenCalledWith({
        id: 'po1',
      }),
    );
  });

  it('失败记录可重试（复用 outOrderNo 二次确认）', async () => {
    mockTrpc.settlement.listProfitSharingOrders.query.mockResolvedValue(paged([FAILED_ORDER]));
    renderWithAntd(<ProfitSharingOrderListPage />);
    await screen.findByText('ORD20261216003');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText(/复用本地唯一单号 PS20261216003/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认重试' }));
    await waitFor(() =>
      expect(mockTrpc.settlement.retryProfitSharingOrder.mutate).toHaveBeenCalledWith({
        id: 'po2',
      }),
    );
  });

  it('引擎未启用时展示醒目提示且管理按钮禁用', async () => {
    mockTrpc.settlement.getProfitSharingEngineStatus.query.mockResolvedValue({
      ...ENGINE,
      enabled: false,
      effectiveEnabled: false,
    });
    renderWithAntd(<ProfitSharingOrderListPage />);
    expect(await screen.findByText(PROFIT_SHARING_DISABLED_HINT)).toBeInTheDocument();
    expect(await screen.findByText('真实分账未启用')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '立即扫描' })).toBeDisabled();
  });

  it('收款方展示：品牌收款单显示「品牌收款」；存量空 payeeSubMchid 回落品牌主商户号', async () => {
    mockTrpc.settlement.listProfitSharingOrders.query.mockResolvedValue(
      paged([LEGACY_BRAND_ORDER]),
    );
    renderWithAntd(<ProfitSharingOrderListPage />);
    expect(await screen.findByText('ORD20261216010')).toBeInTheDocument();
    expect(screen.getAllByText('品牌收款').length).toBeGreaterThan(0);
    expect(screen.getAllByText('1900000109').length).toBeGreaterThan(0);
    expect(screen.getByText('品牌主商户号')).toBeInTheDocument();
  });

  it('门店独立收款单显示「门店收款」与收款方商户号，接收方含品牌显示「品牌」', async () => {
    mockTrpc.settlement.listProfitSharingOrders.query.mockResolvedValue(paged([STORE_PAYEE_ORDER]));
    renderWithAntd(<ProfitSharingOrderListPage />);
    expect(await screen.findByText('ORD20261216009')).toBeInTheDocument();
    expect(screen.getByText('门店收款')).toBeInTheDocument();
    expect(screen.getByText('1900000888')).toBeInTheDocument();
    expect(screen.getByText('品牌 ¥550.00')).toBeInTheDocument();
    expect(screen.getByText('经销商 ¥450.00')).toBeInTheDocument();
  });

  it('详情抽屉展示收款方式/收款方与 BRAND 受益方标签', async () => {
    mockTrpc.settlement.getProfitSharingOrder.query.mockResolvedValue(STORE_PAYEE_ORDER);
    mockTrpc.settlement.listProfitSharingOrders.query.mockResolvedValue(paged([STORE_PAYEE_ORDER]));
    renderWithAntd(<ProfitSharingOrderListPage />);
    await screen.findByText('ORD20261216009');
    fireEvent.click(screen.getByRole('button', { name: '详情' }));
    expect(await screen.findByText('接收方明细')).toBeInTheDocument();
    expect(await screen.findByText('收款方（分账 sub_mchid）')).toBeInTheDocument();
    expect(screen.getAllByText('品牌').length).toBeGreaterThan(0);
  });
});

describe('分账回退页', () => {
  it('展示回退记录并可手动查回退', async () => {
    renderWithAntd(<ProfitSharingReturnListPage />);
    expect(await screen.findByText('PR20261216002')).toBeInTheDocument();
    expect(screen.getByText('回退成功')).toBeInTheDocument();
    expect(screen.getByText('¥50.00')).toBeInTheDocument();
    expect(screen.getByText('华东经销商')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '查回退' }));
    await waitFor(() =>
      expect(mockTrpc.settlement.queryProfitSharingReturn.mutate).toHaveBeenCalledWith({
        id: 'pr1',
      }),
    );
  });

  it('BRAND 受益方回退记录展示「品牌」标签', async () => {
    mockTrpc.settlement.listProfitSharingReturns.query.mockResolvedValue(paged([BRAND_RETURN]));
    renderWithAntd(<ProfitSharingReturnListPage />);
    expect(await screen.findByText('PR20261216003')).toBeInTheDocument();
    expect(screen.getByText('品牌')).toBeInTheDocument();
    expect(screen.getByText('品牌子公司')).toBeInTheDocument();
  });

  it('详情抽屉展示回退字段与原始响应', async () => {
    renderWithAntd(<ProfitSharingReturnListPage />);
    await screen.findByText('PR20261216002');
    fireEvent.click(screen.getByRole('button', { name: '详情' }));
    expect(await screen.findByText('5000000009')).toBeInTheDocument();
    expect(screen.getByText('原始响应（rawResponse）')).toBeInTheDocument();
  });
});

describe('分账账单页', () => {
  it('列表展示账单与 sha256 摘要，详情渲染对账汇总', async () => {
    renderWithAntd(<ProfitSharingBillListPage />);
    expect(await screen.findByText('2026-12-15')).toBeInTheDocument();
    expect(screen.getByText('已核对')).toBeInTheDocument();
    expect(await screen.findByText('abcdef12…cdef12')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '详情' }));
    expect(await screen.findByText('对账差异（0 项）')).toBeInTheDocument();
    expect(screen.getByText('无差异')).toBeInTheDocument();
    expect(screen.getByText(/终态 1 笔/)).toBeInTheDocument();
  });

  it('手动核对某日账单走二次确认并提示核对结果', async () => {
    renderWithAntd(<ProfitSharingBillListPage />);
    await screen.findByText('2026-12-15');
    fireEvent.click(screen.getByRole('button', { name: '手动核对某日账单' }));
    expect(
      await screen.findByText(/申请 → 下载 → 解析 → 与本地当日 FINISHED 执行记录比对/),
    ).toBeInTheDocument();

    const buttons = await screen.findAllByRole('button', { name: '开始核对' });
    // 第一个是表单弹窗 OK；二次确认弹窗出现后点击最后一个
    fireEvent.click(buttons[0]);
    const confirmButtons = await screen.findAllByRole('button', { name: '开始核对' });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() =>
      expect(mockTrpc.settlement.runProfitSharingBillCheck.mutate).toHaveBeenCalledWith({
        billDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      }),
    );
    expect(await screen.findByText(/账单核对完成，与本地一致/)).toBeInTheDocument();
  });
});
