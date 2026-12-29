import { type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithAntd } from '../../../test/render';

const mockTrpc = vi.hoisted(() => ({
  product: {
    getMany: { query: vi.fn() },
    getOne: { query: vi.fn() },
  },
  productCategory: {
    list: { query: vi.fn() },
  },
  settlement: {
    getCap: { query: vi.fn() },
    listRules: { query: vi.fn() },
    getProfitSharingEngineStatus: { query: vi.fn() },
    createRule: { mutate: vi.fn() },
    updateRule: { mutate: vi.fn() },
    toggleRule: { mutate: vi.fn() },
    listLedgers: { query: vi.fn() },
    getLedger: { query: vi.fn() },
    exportLedgers: { query: vi.fn() },
    backfillCompletedOrders: { mutate: vi.fn() },
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mockTrpc,
}));

const downloadCsvMock = vi.hoisted(() => vi.fn());
vi.mock('../utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils')>();
  return { ...actual, downloadCsv: downloadCsvMock };
});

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

const RULE = {
  id: 'r1',
  scope: 'DEFAULT' as const,
  category: null,
  productId: null,
  payeeType: 'BRAND' as const,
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
  dealerName: '华东经销商',
  storeExternalId: 9,
  storeName: '滨江店',
  beauticianName: '美容师小美',
  storeId: 'store-1',
  dealerId: null,
  dealerMerchantId: null,
  storeMerchantId: null,
  status: 'PENDING' as const,
  settledAt: null,
  settledBy: null,
  settleNote: null,
  dealerSettleState: 'IN_BATCH' as const,
  storeSettleState: 'PENDING' as const,
  beauticianSettleState: 'SETTLED' as const,
  dealerBatchNo: 'PB20261227-0001',
  storeBatchNo: null,
  beauticianBatchNo: 'PB20261227-0002',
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

beforeEach(() => {
  vi.clearAllMocks();
  mockTrpc.settlement.getCap.query.mockResolvedValue({ capBps: 5000 });
  mockTrpc.settlement.listRules.query.mockResolvedValue({ items: [RULE], capBps: 5000 });
  mockTrpc.settlement.getProfitSharingEngineStatus.query.mockResolvedValue({
    brandSharingEnabled: true,
  });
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
  mockTrpc.productCategory.list.query.mockResolvedValue([]);
  mockTrpc.product.getMany.query.mockResolvedValue({ items: [] });
  mockTrpc.product.getOne.query.mockResolvedValue(null);
});

describe('分账规则页', () => {
  it('展示上限、收款主体列与规则比例（% / bps），收款方列显示得余款，启停开关调用 toggleRule', async () => {
    renderWithAntd(<RuleListPage />);
    expect(await screen.findByText(/当前分账上限：50%/)).toBeInTheDocument();
    expect(await screen.findByText('12.5%')).toBeInTheDocument();
    expect(screen.getByText('1250 bps')).toBeInTheDocument();
    expect(screen.getByText('5%')).toBeInTheDocument();
    expect(screen.getByText('3%')).toBeInTheDocument();
    expect(screen.getAllByText('收款主体').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('品牌收款')).toBeInTheDocument();
    expect(screen.getByText('品牌得余款')).toBeInTheDocument();
    // BRAND 规则品牌列为收款方：展示「得余款」而非存量比例
    expect(screen.getByText('得余款')).toBeInTheDocument();
    expect(screen.queryByText('2%')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch'));
    await waitFor(() =>
      expect(mockTrpc.settlement.toggleRule.mutate).toHaveBeenCalledWith({
        id: 'r1',
        enabled: false,
      }),
    );
  });

  it('展示规则新的资金进入主体口径文案', async () => {
    renderWithAntd(<RuleListPage />);
    expect(
      await screen.findAllByText(/一条规则 = 资金进入主体（收款主体）\+ 其余三方比例/),
    ).toBeTruthy();
  });

  it('新增规则默认品牌收款：品牌列显示得余款，提交包含 payeeType 且收款方列归零', async () => {
    mockTrpc.settlement.createRule.mutate.mockResolvedValue({ ...RULE, id: 'r-new' });
    renderWithAntd(<RuleListPage />);
    await screen.findByText('12.5%');
    fireEvent.click(screen.getByRole('button', { name: '新增规则' }));
    await screen.findByText(/其余三方比例（%），单列上限 50%（5000 bps）/);
    expect(screen.getByText(/非余款方合计 0 bps（0%）/)).toBeInTheDocument();
    expect(screen.getByDisplayValue('得余款（不填比例）')).toBeInTheDocument();
    // 品牌为收款方：不显示品牌比例输入，显示门店比例输入
    expect(screen.queryByLabelText('品牌比例（%）')).not.toBeInTheDocument();
    expect(screen.getByLabelText('门店比例（%）')).toBeInTheDocument();
    expect(screen.queryByLabelText('受益方')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() =>
      expect(mockTrpc.settlement.createRule.mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          scope: 'DEFAULT',
          payeeType: 'BRAND',
          dealerRateBps: 0,
          storeRateBps: 0,
          beauticianRateBps: 0,
          brandRateBps: 0,
        }),
      ),
    );
  });

  it('切换为门店收款：门店列显示得余款、品牌列可填，提交 payeeType=STORE 且 storeRateBps=0', async () => {
    mockTrpc.settlement.createRule.mutate.mockResolvedValue({
      ...RULE,
      id: 'r-new',
      payeeType: 'STORE',
    });
    renderWithAntd(<RuleListPage />);
    await screen.findByText('12.5%');
    fireEvent.click(screen.getByRole('button', { name: '新增规则' }));
    await screen.findByText(/其余三方比例（%），单列上限 50%（5000 bps）/);

    fireEvent.click(screen.getByText('门店收款（门店得余款）'));
    await waitFor(() =>
      expect(screen.getByText(/门店收款：门店得余款（门店列不填）/)).toBeInTheDocument(),
    );
    expect(screen.getByDisplayValue('得余款（不填比例）')).toBeInTheDocument();
    expect(screen.queryByLabelText('门店比例（%）')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('经销商比例（%）'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('品牌比例（%）'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('美容师比例（%）'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));

    await waitFor(() =>
      expect(mockTrpc.settlement.createRule.mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          payeeType: 'STORE',
          dealerRateBps: 1000,
          brandRateBps: 2000,
          beauticianRateBps: 500,
          storeRateBps: 0,
        }),
      ),
    );
  });

  it('存量基础护理 BRAND 20/10/0/30：列表品牌列得余款；编辑按非余款方 30% 合法保存并归零品牌列', async () => {
    const legacyRule = {
      ...RULE,
      id: 'r-legacy',
      payeeType: 'BRAND' as const,
      dealerRateBps: 2000,
      storeRateBps: 1000,
      beauticianRateBps: 0,
      brandRateBps: 3000,
    };
    mockTrpc.settlement.listRules.query.mockResolvedValue({ items: [legacyRule], capBps: 5000 });
    mockTrpc.settlement.updateRule.mutate.mockResolvedValue({ ...legacyRule, brandRateBps: 0 });
    renderWithAntd(<RuleListPage />);
    expect(await screen.findByText('20%')).toBeInTheDocument();
    expect(screen.getByText('10%')).toBeInTheDocument();
    expect(screen.getByText('得余款')).toBeInTheDocument();
    expect(screen.queryByText('30%')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    await screen.findByText(/非余款方合计 3000 bps（30%）\/ 上限 5000 bps（50%）/);
    expect(screen.getByDisplayValue('得余款（不填比例）')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() =>
      expect(mockTrpc.settlement.updateRule.mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'r-legacy',
          payeeType: 'BRAND',
          dealerRateBps: 2000,
          storeRateBps: 1000,
          beauticianRateBps: 0,
          brandRateBps: 0,
        }),
      ),
    );
  });

  it('超上限规则（保湿修护 20/50/0/10，非余款方合计 70%）：实时提示超限并拦住保存', async () => {
    const overCapRule = {
      ...RULE,
      id: 'r-over',
      payeeType: 'BRAND' as const,
      dealerRateBps: 2000,
      storeRateBps: 5000,
      beauticianRateBps: 0,
      brandRateBps: 1000,
    };
    mockTrpc.settlement.listRules.query.mockResolvedValue({ items: [overCapRule], capBps: 5000 });
    renderWithAntd(<RuleListPage />);
    await screen.findByText('20%');
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    await screen.findByText(/非余款方合计 7000 bps（70%）\/ 上限 5000 bps（50%）/);
    expect(screen.getAllByText(/超过上限 5000 bps/).length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText(/品牌收款规则非余款方比例合计 7000 bps.*超过上限 5000 bps/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() => expect(screen.getByText('保存失败')).toBeInTheDocument());
    expect(mockTrpc.settlement.updateRule.mutate).not.toHaveBeenCalled();
  });

  it('普通服务商分账模式：门店收款选项置灰，编辑历史 STORE 规则保存被前端拦截', async () => {
    mockTrpc.settlement.getProfitSharingEngineStatus.query.mockResolvedValue({
      brandSharingEnabled: false,
    });
    mockTrpc.settlement.listRules.query.mockResolvedValue({
      items: [{ ...RULE, id: 'r-store', payeeType: 'STORE' }],
      capBps: 5000,
    });
    renderWithAntd(<RuleListPage />);
    await screen.findByText('12.5%');

    fireEvent.click(screen.getByRole('button', { name: '新增规则' }));
    const storeRadio = (await screen.findByText('门店收款（门店得余款）')).closest('label');
    expect(storeRadio?.className).toContain('ant-radio-button-wrapper-disabled');
    expect(
      screen.getByText(/当前为普通服务商分账模式（单一收款子商户）：仅支持品牌收款/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));

    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    await screen.findByText(/其余三方比例（%）/);
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    expect(
      await screen.findByText(/门店收款（payeeType=STORE）仅支持连锁品牌分账/),
    ).toBeInTheDocument();
    expect(mockTrpc.settlement.updateRule.mutate).not.toHaveBeenCalled();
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

  it('详情拆解算账基数 → 手续费（费率%）→ 可分配金额', async () => {
    mockTrpc.settlement.getLedger.query.mockResolvedValue({
      ...LEDGER,
      feeRateBps: 60,
      feeAmountFen: 600,
      distributableBaseFen: 99400,
    });
    renderWithAntd(<LedgerListPage />);
    await screen.findByText('ORD20261216001');
    expect(screen.getAllByText('手续费 / 可分配').length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole('button', { name: '详情' }));
    expect(await screen.findByText(/¥6\.00（费率 0\.6%，60 bps）/)).toBeInTheDocument();
    expect(screen.getByText('可分配金额')).toBeInTheDocument();
    expect(screen.getByText('¥994.00')).toBeInTheDocument();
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

describe('记账流水份额结算状态列', () => {
  it('按受益方展示各自结算状态与批次号，详情展示份额状态与旧状态兼容', async () => {
    mockTrpc.settlement.getLedger.query.mockResolvedValue(LEDGER);
    renderWithAntd(<LedgerListPage />);
    await screen.findByText('ORD20261216001');
    expect(screen.getAllByText('份额结算状态').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('在批').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('待结').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('已结').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('PB20261227-0001').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('PB20261227-0002').length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole('button', { name: '详情' }));
    expect(await screen.findByText('旧状态（兼容）')).toBeInTheDocument();
    expect(screen.getByText('经销商份额结算')).toBeInTheDocument();
    expect(screen.getByText('门店份额结算')).toBeInTheDocument();
    expect(screen.getByText('美容师份额结算')).toBeInTheDocument();
  });
});

describe('记账流水页类目快照兼容', () => {
  it('CATEGORY 规则列表显示分类名；编辑历史文本规则以虚拟项兜底，提交仍带旧 category 文本', async () => {
    const categoryRule = {
      ...RULE,
      id: 'r-cat',
      scope: 'CATEGORY' as const,
      categoryId: 'pc_1',
      category: '精华',
    };
    const legacyCategoryRule = {
      ...RULE,
      id: 'r-legacy-cat',
      scope: 'CATEGORY' as const,
      categoryId: null,
      category: '历史类目',
    };
    mockTrpc.productCategory.list.query.mockResolvedValue([
      { id: 'pc_1', name: '精华', sort: 0, status: 'ACTIVE', productCount: 2 },
      { id: 'pc_2', name: '停用类目', sort: 1, status: 'ARCHIVED', productCount: 0 },
    ]);
    mockTrpc.settlement.listRules.query.mockResolvedValue({
      items: [categoryRule, legacyCategoryRule],
      capBps: 5000,
    });
    mockTrpc.settlement.updateRule.mutate.mockResolvedValue(legacyCategoryRule);
    renderWithAntd(<RuleListPage />);
    expect(await screen.findByText('精华')).toBeInTheDocument();
    expect(screen.getByText('历史类目')).toBeInTheDocument();
    expect(mockTrpc.productCategory.list.query).toHaveBeenCalledWith({
      includeArchived: true,
    });

    // 编辑历史文本规则：下拉保留「历史类目（历史文本类目）」并可直接保存
    fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[1]);
    expect(await screen.findByText('历史类目（历史文本类目）')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() =>
      expect(mockTrpc.settlement.updateRule.mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'r-legacy-cat',
          scope: 'CATEGORY',
          categoryId: null,
          category: '历史类目',
        }),
      ),
    );
  });
});

describe('记账流水页类目快照兼容', () => {
  it('规则快照优先展示 categoryName', async () => {
    mockTrpc.settlement.getLedger.query.mockResolvedValue({
      ...LEDGER,
      ruleSnapshot: {
        ...LEDGER.ruleSnapshot,
        rule: {
          ...LEDGER.ruleSnapshot.rule,
          scope: 'CATEGORY' as const,
          categoryId: 'pc_1',
          categoryName: '精华',
          category: '旧文本',
        },
      },
    });
    renderWithAntd(<LedgerListPage />);
    await screen.findByText('ORD20261216001');
    fireEvent.click(screen.getByRole('button', { name: '详情' }));
    expect(await screen.findByText(/类目 精华/)).toBeInTheDocument();
  });

  it('旧快照缺 categoryName 时回退展示 category 文本', async () => {
    mockTrpc.settlement.getLedger.query.mockResolvedValue({
      ...LEDGER,
      ruleSnapshot: {
        ...LEDGER.ruleSnapshot,
        rule: {
          ...LEDGER.ruleSnapshot.rule,
          scope: 'CATEGORY' as const,
          category: '历史类目',
        },
      },
    });
    renderWithAntd(<LedgerListPage />);
    await screen.findByText('ORD20261216001');
    fireEvent.click(screen.getByRole('button', { name: '详情' }));
    expect(await screen.findByText(/类目 历史类目/)).toBeInTheDocument();
  });
});

describe('记账流水详情受益方名称与导出名称列', () => {
  it('详情抽屉展示经销商/门店/美容师名称 + 本地 ID + 外部 ID，且原独立外部 ID 行已合并', async () => {
    mockTrpc.settlement.getLedger.query.mockResolvedValue(LEDGER);
    renderWithAntd(<LedgerListPage />);
    await screen.findByText('ORD20261216001');
    fireEvent.click(screen.getByRole('button', { name: '详情' }));

    expect(await screen.findByText('华东经销商')).toBeInTheDocument();
    expect(screen.getByText('滨江店')).toBeInTheDocument();
    expect(screen.getByText('美容师小美')).toBeInTheDocument();
    expect(screen.getByText('ID：— · 外部 ID：88')).toBeInTheDocument();
    expect(screen.getByText('ID：store-1 · 外部 ID：9')).toBeInTheDocument();
    expect(screen.getByText('外部 ID：301')).toBeInTheDocument();
    // 原单独的外部 ID / 本地 ID 行已并入对应主体行，不重复展示
    expect(screen.queryByText('经销商外部 ID')).not.toBeInTheDocument();
    expect(screen.queryByText('门店外部 ID')).not.toBeInTheDocument();
    expect(screen.queryByText('美容师外部 ID')).not.toBeInTheDocument();
    expect(screen.queryByText('门店 ID')).not.toBeInTheDocument();
    expect(screen.queryByText('经销商 ID')).not.toBeInTheDocument();
  });

  it('详情名称缺失/为 null 时展示 —，仍保留 ID', async () => {
    mockTrpc.settlement.getLedger.query.mockResolvedValue({
      ...LEDGER,
      dealerName: null,
      storeName: undefined,
      beauticianName: null,
    });
    renderWithAntd(<LedgerListPage />);
    await screen.findByText('ORD20261216001');
    fireEvent.click(screen.getByRole('button', { name: '详情' }));

    expect(await screen.findByText('ID：— · 外部 ID：88')).toBeInTheDocument();
    expect(screen.getByText('ID：store-1 · 外部 ID：9')).toBeInTheDocument();
    expect(screen.getByText('外部 ID：301')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(3);
  });

  it('CSV 导出包含经销商/门店/美容师名称列及对应值', async () => {
    mockTrpc.settlement.exportLedgers.query.mockResolvedValue({
      rows: [
        {
          orderNo: 'ORD20261216001',
          source: 'MINIAPP',
          recordedAt: '2026-12-16T03:00:00.000Z',
          calcBaseFen: 100000,
          feeRateBps: 60,
          feeAmountFen: 600,
          distributableBaseFen: 99400,
          dealerRateBps: 1250,
          dealerAmountFen: 12500,
          storeRateBps: 500,
          storeAmountFen: 5000,
          beauticianRateBps: 300,
          beauticianAmountFen: 3000,
          brandAmountFen: 79500,
          dealerExternalId: 88,
          dealerName: '华东经销商',
          storeExternalId: 9,
          storeName: '滨江店',
          beauticianExternalId: 301,
          beauticianName: '美容师小美',
          storeId: 'store-1',
          status: 'PENDING',
          settledAt: null,
          settledBy: null,
          settleNote: null,
        },
      ],
    });
    renderWithAntd(<LedgerListPage />);
    await screen.findByText('ORD20261216001');
    fireEvent.click(screen.getByRole('button', { name: /导出 CSV/ }));

    await waitFor(() => expect(downloadCsvMock).toHaveBeenCalledTimes(1));
    const [, headers, rows] = downloadCsvMock.mock.calls[0] as [string, string[], unknown[][]];
    expect(headers).toEqual(
      expect.arrayContaining([
        '经销商名称',
        '门店名称',
        '美容师名称',
        '手续费率(%)',
        '手续费(元)',
        '可分配金额(元)',
      ]),
    );
    const firstRow = rows[0];
    expect(firstRow[headers.indexOf('手续费率(%)')]).toBe('0.6%');
    expect(firstRow[headers.indexOf('手续费(元)')]).toBe('6.00');
    expect(firstRow[headers.indexOf('可分配金额(元)')]).toBe('994.00');
    expect(firstRow[headers.indexOf('经销商名称')]).toBe('华东经销商');
    expect(firstRow[headers.indexOf('门店名称')]).toBe('滨江店');
    expect(firstRow[headers.indexOf('美容师名称')]).toBe('美容师小美');
    // 名称列紧邻各自外部 ID 列
    expect(headers.indexOf('经销商名称')).toBe(headers.indexOf('经销商外部ID') + 1);
    expect(headers.indexOf('门店名称')).toBe(headers.indexOf('门店外部ID') + 1);
    expect(headers.indexOf('美容师名称')).toBe(headers.indexOf('美容师外部ID') + 1);
  });
});
