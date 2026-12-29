import { type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithAntd } from '../../../test/render';

const mockTrpc = vi.hoisted(() => ({
  settlement: {
    getProfitSharingEngineStatus: { query: vi.fn() },
    previewSettlementBatchCandidates: { query: vi.fn() },
    createSettlementBatch: { mutate: vi.fn() },
    listSettlementBatches: { query: vi.fn() },
    getSettlementBatch: { query: vi.fn() },
    updateSettlementBatchInvoice: { mutate: vi.fn() },
    releaseSettlementBatch: { mutate: vi.fn() },
    releaseSettlementBatches: { mutate: vi.fn() },
    cancelSettlementBatch: { mutate: vi.fn() },
    exportSettlementBatches: { query: vi.fn() },
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mockTrpc,
}));

vi.mock('../../../shared/components/PermissionGuard', () => ({
  PermissionGuard: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('../../../shared/components/OSSUploadMultiple', () => ({
  OSSUploadMultiple: ({
    value = [],
    onChange,
  }: {
    value?: string[];
    onChange?: (urls: string[]) => void;
  }) => (
    <div data-testid="mock-upload">
      <button
        type="button"
        onClick={() => onChange?.([...(value ?? []), 'https://example.com/upload.jpg'])}
      >
        mock-upload
      </button>
    </div>
  ),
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

import { SettlementBatchListPage } from './SettlementBatchListPage';

const ENGINE = {
  enabled: true,
  wxPayMode: 'partner',
  partnerMode: true,
  effectiveEnabled: true,
  afterSaleDays: 7,
  maxRetry: 3,
  billEnabled: false,
  autoExecute: false,
  partnerClientReady: true,
};

const BATCH = {
  id: 'b1',
  batchNo: 'PB20261227-0001',
  beneficiaryType: 'DEALER' as const,
  beneficiaryKey: '88',
  beneficiaryName: '华东经销商',
  periodStart: '2026-12-01T00:00:00.000Z',
  periodEnd: '2027-01-01T00:00:00.000Z',
  orderCount: 2,
  totalAmountFen: 25000,
  status: 'DRAFT' as const,
  invoiceNo: null,
  invoiceAmountFen: null,
  invoicedAt: null,
  invoiceImageUrls: [],
  invoiceRemark: null,
  invoicedById: null,
  invoicedByName: null,
  invoicedAtSubmit: null,
  settlementMethod: null,
  settledAt: null,
  settledBy: null,
  settleNote: null,
  voucherImageUrls: [],
  createdById: 'a1',
  createdByName: 'admin',
  createdAt: '2026-12-27T02:00:00.000Z',
  updatedAt: '2026-12-27T02:00:00.000Z',
};

const INVOICED_BATCH = {
  ...BATCH,
  id: 'b2',
  batchNo: 'PB20261227-0002',
  status: 'INVOICED' as const,
  invoiceNo: 'INV001',
  invoiceAmountFen: 25000,
  invoicedAt: '2026-12-27T00:00:00.000Z',
  invoiceImageUrls: ['https://example.com/inv.jpg'],
  invoicedByName: '华东经销商',
  invoicedAtSubmit: '2026-12-27T03:00:00.000Z',
};

const SETTLED_BATCH = {
  ...BATCH,
  id: 'b3',
  batchNo: 'PB20261227-0003',
  status: 'SETTLED' as const,
  settlementMethod: 'OFFLINE' as const,
  settledAt: '2026-12-27T05:00:00.000Z',
  settledBy: 'admin',
};

const BATCH_ITEMS = [
  {
    id: 'bi1',
    batchId: 'b1',
    ledgerId: 'l1',
    beneficiaryType: 'DEALER' as const,
    beneficiaryKey: '88',
    amountFen: 12500,
    createdAt: '2026-12-27T02:00:00.000Z',
    removedAt: null,
    orderId: 'o1',
    orderNo: 'ORD20261216001',
    source: 'MINIAPP' as const,
    calcBaseFen: 100000,
    recordedAt: '2026-12-16T03:00:00.000Z',
  },
  {
    id: 'bi2',
    batchId: 'b1',
    ledgerId: 'l2',
    beneficiaryType: 'DEALER' as const,
    beneficiaryKey: '88',
    amountFen: 12500,
    createdAt: '2026-12-27T02:00:00.000Z',
    removedAt: null,
    orderId: 'o2',
    orderNo: 'ORD20261216002',
    source: 'MINIAPP' as const,
    calcBaseFen: 100000,
    recordedAt: '2026-12-16T04:00:00.000Z',
  },
];

const PREVIEW = {
  beneficiaryType: 'DEALER' as const,
  beneficiaryKey: '88',
  beneficiaryName: '华东经销商',
  periodStart: '2026-12-01T00:00:00.000Z',
  periodEnd: '2027-01-01T00:00:00.000Z',
  orderCount: 2,
  totalAmountFen: 25000,
  items: [
    {
      ledgerId: 'l1',
      orderId: 'o1',
      orderNo: 'ORD20261216001',
      source: 'MINIAPP' as const,
      calcBaseFen: 100000,
      feeRateBps: 60,
      feeAmountFen: 600,
      distributableBaseFen: 99400,
      amountFen: 12500,
      recordedAt: '2026-12-16T03:00:00.000Z',
    },
    {
      ledgerId: 'l2',
      orderId: 'o2',
      orderNo: 'ORD20261216002',
      source: 'MINIAPP' as const,
      calcBaseFen: 100000,
      amountFen: 12500,
      recordedAt: '2026-12-16T04:00:00.000Z',
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  mockTrpc.settlement.getProfitSharingEngineStatus.query.mockResolvedValue(ENGINE);
  mockTrpc.settlement.listSettlementBatches.query.mockResolvedValue({
    items: [BATCH, INVOICED_BATCH, SETTLED_BATCH],
    total: 3,
    page: 1,
    pageSize: 20,
    totalPages: 1,
  });
  mockTrpc.settlement.previewSettlementBatchCandidates.query.mockResolvedValue(PREVIEW);
  mockTrpc.settlement.createSettlementBatch.mutate.mockResolvedValue({
    batch: { ...BATCH, id: 'b-new', batchNo: 'PB20261227-0009' },
    items: BATCH_ITEMS,
  });
  mockTrpc.settlement.getSettlementBatch.query.mockResolvedValue({
    batch: BATCH,
    items: BATCH_ITEMS,
  });
  mockTrpc.settlement.updateSettlementBatchInvoice.mutate.mockResolvedValue({
    ...BATCH,
    status: 'INVOICED',
    invoiceNo: 'INV-888',
  });
  mockTrpc.settlement.releaseSettlementBatch.mutate.mockResolvedValue({
    batch: { ...BATCH, status: 'SETTLED', settlementMethod: 'OFFLINE' },
    settledCount: 2,
    fullySettledLedgerCount: 1,
  });
  mockTrpc.settlement.releaseSettlementBatches.mutate.mockResolvedValue({
    batches: [{ ...BATCH, status: 'EXECUTING' }],
    ledgerIds: ['l1', 'l2'],
    scan: {},
  });
  mockTrpc.settlement.cancelSettlementBatch.mutate.mockResolvedValue({
    ...BATCH,
    status: 'CANCELLED',
  });
  mockTrpc.settlement.exportSettlementBatches.query.mockResolvedValue({
    rows: [
      {
        batchNo: BATCH.batchNo,
        beneficiaryType: 'DEALER',
        beneficiaryKey: '88',
        beneficiaryName: '华东经销商',
        periodStart: BATCH.periodStart,
        periodEnd: BATCH.periodEnd,
        orderCount: 2,
        totalAmountFen: 25000,
        status: 'DRAFT',
        invoiceNo: null,
        invoiceAmountFen: null,
        invoicedAt: null,
        settlementMethod: null,
        settledAt: null,
        settledBy: null,
        settleNote: null,
        createdAt: BATCH.createdAt,
      },
    ],
  });
});

function findBatchRow(batchNo: string): HTMLElement {
  return screen.getByText(batchNo).closest('tr') as HTMLElement;
}

describe('批量分账页列表', () => {
  it('展示顶部汇总卡、批次行、发票列（有票/未登记）与结算方式', async () => {
    renderWithAntd(<SettlementBatchListPage embedded />);
    expect(await screen.findByText('PB20261227-0001')).toBeInTheDocument();
    expect(screen.getAllByText('待开票').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('待放行').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('执行中').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('已结算').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('INV001')).toBeInTheDocument();
    expect(screen.getAllByText('未登记').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('线下打款')).toBeInTheDocument();
    // 新建批次按钮在 embedded 模式工具栏中
    expect(screen.getByRole('button', { name: '新建批次' })).toBeInTheDocument();
  });

  it('新建批次：预览候选、部分勾选后调用 createSettlementBatch 并传入 ledgerIds', async () => {
    renderWithAntd(<SettlementBatchListPage embedded />);
    await screen.findByText('PB20261227-0001');
    fireEvent.click(screen.getByRole('button', { name: '新建批次' }));
    await screen.findByText('查询候选明细');

    fireEvent.change(screen.getByLabelText('受益方 Key'), { target: { value: '88' } });
    fireEvent.click(screen.getByRole('button', { name: '查询候选明细' }));

    await waitFor(() =>
      expect(mockTrpc.settlement.previewSettlementBatchCandidates.query).toHaveBeenCalledWith(
        expect.objectContaining({
          beneficiaryType: 'DEALER',
          beneficiaryKey: '88',
          periodStart: expect.any(String),
          periodEnd: expect.any(String),
        }),
      ),
    );
    expect(await screen.findByText('ORD20261216001')).toBeInTheDocument();
    expect(screen.getAllByText('手续费 / 可分配').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/可分配 ¥994\.00/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/已选 2 笔 · 合计/)).toBeInTheDocument();

    // 取消勾选第一条候选
    const firstCandidateRow = screen.getByText('ORD20261216001').closest('tr') as HTMLElement;
    fireEvent.click(within(firstCandidateRow).getByRole('checkbox'));
    expect(screen.getByText(/已选 1 笔 · 合计/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '创建批次' }));
    await waitFor(() =>
      expect(mockTrpc.settlement.createSettlementBatch.mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          beneficiaryType: 'DEALER',
          beneficiaryKey: '88',
          ledgerIds: ['l2'],
        }),
      ),
    );
    expect(await screen.findByText(/已创建结算批次 PB20261227-0009/)).toBeInTheDocument();
  });

  it('新建批次：候选为空时展示清晰提示', async () => {
    mockTrpc.settlement.previewSettlementBatchCandidates.query.mockResolvedValue({
      ...PREVIEW,
      orderCount: 0,
      totalAmountFen: 0,
      items: [],
    });
    renderWithAntd(<SettlementBatchListPage embedded />);
    await screen.findByText('PB20261227-0001');
    fireEvent.click(screen.getByRole('button', { name: '新建批次' }));
    fireEvent.change(screen.getByLabelText('受益方 Key'), { target: { value: '88' } });
    fireEvent.click(screen.getByRole('button', { name: '查询候选明细' }));
    expect(await screen.findByText('暂无可入批的结算明细')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '创建批次' })).toBeDisabled();
  });
});

describe('批次详情与放行', () => {
  it('详情展示摘要与明细；补录发票；线下放行调用 releaseSettlementBatch', async () => {
    renderWithAntd(<SettlementBatchListPage embedded />);
    await screen.findByText('PB20261227-0001');
    fireEvent.click(within(findBatchRow('PB20261227-0001')).getByRole('button', { name: '详情' }));

    await waitFor(() =>
      expect(mockTrpc.settlement.getSettlementBatch.query).toHaveBeenCalledWith({
        id: 'b1',
      }),
    );
    expect(await screen.findByText('批次详情 · PB20261227-0001')).toBeInTheDocument();
    expect(await screen.findByText('ORD20261216001')).toBeInTheDocument();
    expect(screen.getByText('批次明细')).toBeInTheDocument();

    // 补录发票
    fireEvent.click(screen.getByRole('button', { name: '补录发票' }));
    fireEvent.change(screen.getByLabelText('发票号'), { target: { value: 'INV-888' } });
    fireEvent.click(screen.getByRole('button', { name: 'mock-upload' }));
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() =>
      expect(mockTrpc.settlement.updateSettlementBatchInvoice.mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'b1',
          invoiceNo: 'INV-888',
          invoiceAmountFen: 25000,
          invoiceImageUrls: ['https://example.com/upload.jpg'],
        }),
      ),
    );

    // 线下结算放行
    fireEvent.click(screen.getByRole('button', { name: '线下结算登记放行' }));
    fireEvent.change(screen.getByPlaceholderText(/银行转账回单/), {
      target: { value: '银行转账 #123' },
    });
    fireEvent.click(screen.getByRole('button', { name: '确认放行' }));
    await waitFor(() =>
      expect(mockTrpc.settlement.releaseSettlementBatch.mutate).toHaveBeenCalledWith({
        id: 'b1',
        method: 'OFFLINE',
        settleNote: '银行转账 #123',
        voucherImageUrls: null,
      }),
    );
    expect(await screen.findByText(/线下结算已放行/)).toBeInTheDocument();
  });

  it('线下放行后端报错（未登记发票）时在弹窗内展示错误信息', async () => {
    mockTrpc.settlement.releaseSettlementBatch.mutate.mockRejectedValueOnce(
      new Error('放行前须先登记发票（发票号、含税金额、开票日期、发票图片）'),
    );
    renderWithAntd(<SettlementBatchListPage embedded />);
    await screen.findByText('PB20261227-0001');
    fireEvent.click(within(findBatchRow('PB20261227-0001')).getByRole('button', { name: '放行' }));
    fireEvent.click(await screen.findByRole('button', { name: '线下打款登记放行' }));
    fireEvent.click(screen.getByRole('button', { name: '确认放行' }));
    expect(await screen.findByText('线下放行失败')).toBeInTheDocument();
    expect(screen.getByText(/放行前须先登记发票/)).toBeInTheDocument();
  });

  it('多选批次微信分账放行：展示引擎状态并调用 releaseSettlementBatches', async () => {
    renderWithAntd(<SettlementBatchListPage embedded />);
    await screen.findByText('PB20261227-0001');
    fireEvent.click(within(findBatchRow('PB20261227-0001')).getByRole('checkbox'));
    fireEvent.click(within(findBatchRow('PB20261227-0002')).getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: '微信分账放行（已选 2）' }));

    expect(await screen.findByText(/微信真实分账引擎：已开启/)).toBeInTheDocument();
    expect(
      screen.getByText(/同一订单全部应结份额需一起放行；含美容师份额的订单不支持微信分账/),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/发票已收到/), {
      target: { value: '发票齐全，放行' },
    });
    fireEvent.click(screen.getByRole('button', { name: '确认放行' }));
    await waitFor(() =>
      expect(mockTrpc.settlement.releaseSettlementBatches.mutate).toHaveBeenCalledWith({
        ids: ['b1', 'b2'],
        method: 'WX_PROFIT_SHARING',
        settleNote: '发票齐全，放行',
      }),
    );
    expect(await screen.findByText(/已放行 1 个批次进入微信分账执行/)).toBeInTheDocument();
  });

  it('微信分账放行：引擎未开启时提示并禁用确认', async () => {
    mockTrpc.settlement.getProfitSharingEngineStatus.query.mockResolvedValue({
      ...ENGINE,
      enabled: false,
      effectiveEnabled: false,
    });
    renderWithAntd(<SettlementBatchListPage embedded />);
    await screen.findByText('PB20261227-0001');
    fireEvent.click(within(findBatchRow('PB20261227-0001')).getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: '微信分账放行（已选 1）' }));
    expect(await screen.findByText(/微信真实分账引擎：未开启/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认放行' })).toBeDisabled();
  });

  it('取消批次填写原因后调用 cancelSettlementBatch', async () => {
    renderWithAntd(<SettlementBatchListPage embedded />);
    await screen.findByText('PB20261227-0001');
    fireEvent.click(within(findBatchRow('PB20261227-0001')).getByRole('button', { name: '取消' }));
    expect(await screen.findByText('取消批次 · PB20261227-0001')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/重新合并周期/), {
      target: { value: '受益方要求重新合并' },
    });
    fireEvent.click(screen.getByRole('button', { name: '确认取消批次' }));
    await waitFor(() =>
      expect(mockTrpc.settlement.cancelSettlementBatch.mutate).toHaveBeenCalledWith({
        id: 'b1',
        reason: '受益方要求重新合并',
      }),
    );
    expect(await screen.findByText(/批次已取消/)).toBeInTheDocument();
  });

  it('导出 CSV 调用 exportSettlementBatches 并提示导出数量', async () => {
    renderWithAntd(<SettlementBatchListPage embedded />);
    await screen.findByText('PB20261227-0001');
    fireEvent.click(screen.getByRole('button', { name: '导出 CSV' }));
    await waitFor(() =>
      expect(mockTrpc.settlement.exportSettlementBatches.query).toHaveBeenCalled(),
    );
    expect(await screen.findByText(/已导出 1 个批次/)).toBeInTheDocument();
  });
});
