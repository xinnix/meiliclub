import { describe, expect, it } from 'vitest';
import {
  CreateProfitSharingReturnSchema,
  CreateProfitSharingRuleSchema,
  GenerateSettlementStatementsSchema,
  PROFIT_SHARING_AFTERSALE_DAYS_DEFAULT,
  PROFIT_SHARING_AFTERSALE_DAYS_KEY,
  PROFIT_SHARING_BILL_ENABLED_KEY,
  PROFIT_SHARING_CAP_BPS_DEFAULT,
  PROFIT_SHARING_CAP_BPS_KEY,
  PROFIT_SHARING_FEE_BPS_DEFAULT,
  PROFIT_SHARING_FEE_BPS_KEY,
  PROFIT_SHARING_FEE_BPS_MAX,
  normalizeFeeRateBps,
  PROFIT_SHARING_ENABLED_KEY,
  PROFIT_SHARING_MAX_RETRY_DEFAULT,
  PROFIT_SHARING_MAX_RETRY_KEY,
  getReceiverRateSum,
  normalizeRuleRates,
  validateRuleRates,
  ProfitSharingBeneficiarySchema,
  ProfitSharingBillListQuerySchema,
  ProfitSharingBillStatusSchema,
  ProfitSharingEngineStatusSchema,
  ProfitSharingLedgerSchema,
  ProfitSharingPayeeTypeSchema,
  ProfitSharingOrderListQuerySchema,
  ProfitSharingOrderSchema,
  ProfitSharingOrderStatusSchema,
  ProfitSharingReturnListQuerySchema,
  ProfitSharingReturnStatusSchema,
  RunProfitSharingBillCheckSchema,
  SettleStatementOfflineSchema,
  CancelSettlementBatchSchema,
  CreateSettlementBatchSchema,
  isSettlementImageUrl,
  PreviewSettlementBatchSchema,
  PROFIT_SHARING_AUTO_EXECUTE_DEFAULT,
  PROFIT_SHARING_AUTO_EXECUTE_KEY,
  ProfitSharingBatchSchema,
  ReleaseSettlementBatchSchema,
  ReleaseSettlementBatchesSchema,
  SettlementBatchInvoiceFieldsSchema,
  StaffSettlementBatchListQuerySchema,
  StaffSettlementLedgerItemSchema,
  StaffSettlementLedgerListQuerySchema,
  StaffSettlementLedgerListResultSchema,
  SubmitSettlementBatchInvoiceSchema,
  UpdateSettlementBatchInvoiceSchema,
} from './settlement.js';

describe('分账规则契约', () => {
  it('常量口径：上限键与默认 5000', () => {
    expect(PROFIT_SHARING_CAP_BPS_KEY).toBe('PROFIT_SHARING_CAP_BPS');
    expect(PROFIT_SHARING_CAP_BPS_DEFAULT).toBe(5000);
  });

  it('DEFAULT 规则接受空维度，四列比例缺省 0，payeeType 缺省 BRAND', () => {
    const parsed = CreateProfitSharingRuleSchema.parse({
      scope: 'DEFAULT',
      dealerRateBps: 1000,
    });
    expect(parsed).toMatchObject({
      payeeType: 'BRAND',
      dealerRateBps: 1000,
      storeRateBps: 0,
      beauticianRateBps: 0,
      brandRateBps: 0,
    });
  });

  it('合法非余款方三列合计 ≤ 10000 放行，收款方列归一化归零', () => {
    const brandParsed = CreateProfitSharingRuleSchema.parse({
      scope: 'DEFAULT',
      payeeType: 'BRAND',
      dealerRateBps: 2000,
      storeRateBps: 3000,
      beauticianRateBps: 2000,
      brandRateBps: 3000, // 收款方列（品牌）不参与校验，保存时归零
    });
    expect(brandParsed).toMatchObject({
      payeeType: 'BRAND',
      dealerRateBps: 2000,
      storeRateBps: 3000,
      beauticianRateBps: 2000,
      brandRateBps: 0,
    });

    const storeParsed = CreateProfitSharingRuleSchema.parse({
      scope: 'DEFAULT',
      payeeType: 'STORE',
      brandRateBps: 1500,
      dealerRateBps: 2000,
      beauticianRateBps: 500,
      storeRateBps: 4000, // 收款方列（门店）不参与校验，保存时归零
    });
    expect(storeParsed).toMatchObject({
      payeeType: 'STORE',
      brandRateBps: 1500,
      dealerRateBps: 2000,
      beauticianRateBps: 500,
      storeRateBps: 0,
    });
  });

  it('非余款方三列合计 > 10000 被拒绝（收款方列不计入）', () => {
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        scope: 'DEFAULT',
        payeeType: 'BRAND',
        dealerRateBps: 3001,
        storeRateBps: 3000,
        beauticianRateBps: 4000,
      }).success,
    ).toBe(false);
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        scope: 'DEFAULT',
        payeeType: 'STORE',
        brandRateBps: 4000,
        dealerRateBps: 3000,
        beauticianRateBps: 3001,
      }).success,
    ).toBe(false);
    // 收款方列很大但非余款方合法 → 放行并归零
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        scope: 'DEFAULT',
        payeeType: 'BRAND',
        dealerRateBps: 1000,
        brandRateBps: 5000,
      }).success,
    ).toBe(true);
  });

  it('非法 payeeType 被拒绝', () => {
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        scope: 'DEFAULT',
        payeeType: 'DEALER',
        dealerRateBps: 100,
      }).success,
    ).toBe(false);
  });

  it('CATEGORY 必须有类目且不能带 productId', () => {
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        scope: 'CATEGORY',
        storeRateBps: 500,
      }).success,
    ).toBe(false);
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        scope: 'CATEGORY',
        category: '精华',
        storeRateBps: 500,
      }).success,
    ).toBe(true);
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        scope: 'CATEGORY',
        category: '精华',
        productId: 'p1',
        storeRateBps: 500,
      }).success,
    ).toBe(false);
  });

  it('PRODUCT 必须有 productId；四列分别 0–5000 整数', () => {
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        scope: 'PRODUCT',
        dealerRateBps: 100,
      }).success,
    ).toBe(false);
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        scope: 'PRODUCT',
        productId: 'p1',
        dealerRateBps: 5001,
      }).success,
    ).toBe(false);
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        scope: 'PRODUCT',
        productId: 'p1',
        dealerRateBps: 12.5,
      }).success,
    ).toBe(false);
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        scope: 'PRODUCT',
        productId: 'p1',
        beauticianRateBps: -1,
      }).success,
    ).toBe(false);
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        scope: 'PRODUCT',
        productId: 'p1',
        beauticianRateBps: 100,
      }).success,
    ).toBe(true);
  });

  it('受益方枚举含 BEAUTICIAN / BRAND', () => {
    expect(ProfitSharingBeneficiarySchema.safeParse('BRAND').success).toBe(true);
    expect(ProfitSharingBeneficiarySchema.safeParse('DEALER').success).toBe(true);
    expect(ProfitSharingBeneficiarySchema.safeParse('BEAUTICIAN').success).toBe(true);
    expect(ProfitSharingBeneficiarySchema.safeParse('OTHER').success).toBe(false);
  });

  it('生效截止早于起始被拒绝', () => {
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        scope: 'DEFAULT',
        dealerRateBps: 100,
        effectiveFrom: '2026-12-20T00:00:00Z',
        effectiveTo: '2026-12-10T00:00:00Z',
      }).success,
    ).toBe(false);
  });
});

describe('规则比例校验（保存与算账同源）', () => {
  const rates = (o: Partial<Record<string, number>> = {}) => ({
    dealerRateBps: 0,
    storeRateBps: 0,
    beauticianRateBps: 0,
    brandRateBps: 0,
    ...o,
  });

  it('normalizeRuleRates：收款方列强制归零', () => {
    expect(normalizeRuleRates('BRAND', rates({ brandRateBps: 3000, dealerRateBps: 2000 }))).toEqual(
      rates({ brandRateBps: 0, dealerRateBps: 2000 }),
    );
    expect(normalizeRuleRates('STORE', rates({ storeRateBps: 3000, brandRateBps: 1500 }))).toEqual(
      rates({ storeRateBps: 0, brandRateBps: 1500 }),
    );
  });

  it('getReceiverRateSum：BRAND 卡经销商+门店+美容师；STORE 卡品牌+经销商+美容师（忽略收款方列）', () => {
    expect(
      getReceiverRateSum(
        'BRAND',
        rates({
          dealerRateBps: 2000,
          storeRateBps: 1000,
          beauticianRateBps: 500,
          brandRateBps: 4000,
        }),
      ),
    ).toBe(3500);
    expect(
      getReceiverRateSum(
        'STORE',
        rates({
          brandRateBps: 1500,
          dealerRateBps: 2000,
          beauticianRateBps: 500,
          storeRateBps: 5000,
        }),
      ),
    ).toBe(4000);
  });

  it('validateRuleRates：合法/超 cap/单列超限/非法值', () => {
    expect(
      validateRuleRates('BRAND', rates({ dealerRateBps: 2000, storeRateBps: 1000 }), 5000),
    ).toBeNull();
    expect(
      validateRuleRates('BRAND', rates({ dealerRateBps: 3000, storeRateBps: 3000 }), 5000),
    ).toMatchObject({ code: 'CAP_EXCEEDED' });
    // 收款方列不参与：BRAND 下 brandRateBps 超 cap 也不报错
    expect(validateRuleRates('BRAND', rates({ brandRateBps: 5000 }), 3000)).toBeNull();
    // STORE 下 storeRateBps 不参与
    expect(validateRuleRates('STORE', rates({ storeRateBps: 5000 }), 3000)).toBeNull();
    expect(
      validateRuleRates('STORE', rates({ brandRateBps: 3000, dealerRateBps: 2000 }), 4000),
    ).toMatchObject({ code: 'CAP_EXCEEDED' });
    expect(validateRuleRates('BRAND', rates({ dealerRateBps: 5001 }), 10000)).toMatchObject({
      code: 'INVALID_RATE',
      field: 'dealerRateBps',
    });
    expect(validateRuleRates('BRAND', rates({ beauticianRateBps: -1 }), 5000)).toMatchObject({
      code: 'INVALID_RATE',
      field: 'beauticianRateBps',
    });
    // 单列超过当前 cap（cap=3000 时 3500）
    expect(validateRuleRates('BRAND', rates({ storeRateBps: 3500 }), 3000)).toMatchObject({
      code: 'INVALID_RATE',
      field: 'storeRateBps',
    });
  });
});

describe('对账单契约', () => {
  it('周期结束必须晚于开始', () => {
    expect(
      GenerateSettlementStatementsSchema.safeParse({
        periodStart: '2026-12-01T00:00:00Z',
        periodEnd: '2026-12-01T00:00:00Z',
      }).success,
    ).toBe(false);
    expect(
      GenerateSettlementStatementsSchema.safeParse({
        periodStart: '2026-12-01T00:00:00Z',
        periodEnd: '2027-01-01T00:00:00Z',
      }).success,
    ).toBe(true);
  });

  it('线下结算登记入参', () => {
    expect(SettleStatementOfflineSchema.safeParse({ statementId: 's1' }).success).toBe(true);
    expect(SettleStatementOfflineSchema.safeParse({ statementId: '' }).success).toBe(false);
  });
});

describe('真实分账执行引擎契约（第 3 步批 3A）', () => {
  it('常量口径：开关/售后期/重试/账单键与默认值', () => {
    expect(PROFIT_SHARING_ENABLED_KEY).toBe('PROFIT_SHARING_ENABLED');
    expect(PROFIT_SHARING_AFTERSALE_DAYS_KEY).toBe('PROFIT_SHARING_AFTERSALE_DAYS');
    expect(PROFIT_SHARING_AFTERSALE_DAYS_DEFAULT).toBe(7);
    expect(PROFIT_SHARING_MAX_RETRY_KEY).toBe('PROFIT_SHARING_MAX_RETRY');
    expect(PROFIT_SHARING_MAX_RETRY_DEFAULT).toBe(3);
    expect(PROFIT_SHARING_BILL_ENABLED_KEY).toBe('PROFIT_SHARING_BILL_ENABLED');
  });

  it('状态枚举拒绝非法值', () => {
    expect(ProfitSharingOrderStatusSchema.safeParse('FINISHED').success).toBe(true);
    expect(ProfitSharingOrderStatusSchema.safeParse('UNFROZEN').success).toBe(true);
    expect(ProfitSharingOrderStatusSchema.safeParse('UNKNOWN').success).toBe(false);
    expect(ProfitSharingReturnStatusSchema.safeParse('PROCESSING').success).toBe(true);
    expect(ProfitSharingReturnStatusSchema.safeParse('DONE').success).toBe(false);
    expect(ProfitSharingBillStatusSchema.safeParse('CHECKED').success).toBe(true);
    expect(ProfitSharingBillStatusSchema.safeParse('PENDING').success).toBe(false);
  });

  it('手动回退入参：金额为正整数，必填项非空', () => {
    expect(
      CreateProfitSharingReturnSchema.safeParse({
        profitSharingOrderId: 'ps1',
        receiverAccount: '1900000111',
        amountFen: 100,
      }).success,
    ).toBe(true);
    expect(
      CreateProfitSharingReturnSchema.safeParse({
        profitSharingOrderId: 'ps1',
        receiverAccount: '1900000111',
        amountFen: 0,
      }).success,
    ).toBe(false);
    expect(
      CreateProfitSharingReturnSchema.safeParse({
        profitSharingOrderId: 'ps1',
        receiverAccount: '1900000111',
        amountFen: 1.5,
      }).success,
    ).toBe(false);
    expect(
      CreateProfitSharingReturnSchema.safeParse({
        profitSharingOrderId: '',
        receiverAccount: '1900000111',
        amountFen: 100,
      }).success,
    ).toBe(false);
  });

  it('账单核对入参：billDate 必须 YYYY-MM-DD，可缺省', () => {
    expect(RunProfitSharingBillCheckSchema.safeParse(undefined).success).toBe(true);
    expect(RunProfitSharingBillCheckSchema.safeParse({}).success).toBe(true);
    expect(RunProfitSharingBillCheckSchema.safeParse({ billDate: '2026-12-19' }).success).toBe(
      true,
    );
    expect(RunProfitSharingBillCheckSchema.safeParse({ billDate: '2026/12/19' }).success).toBe(
      false,
    );
  });

  it('执行记录/回退/账单输出 DTO 校验', () => {
    const order = {
      id: 'ps1',
      orderId: 'o1',
      orderNo: 'WS1',
      outOrderNo: 'PS1',
      transactionId: 'tx1',
      brandMchid: '1900000100',
      payeeSubMchid: '1900000100',
      spMchid: '1900000001',
      amountFen: 10000,
      receivers: [
        {
          type: 'MERCHANT_ID',
          account: '1900000111',
          name: '甲',
          amountFen: 1000,
          description: 'd',
        },
      ],
      status: 'FINISHED',
      completedAt: '2026-12-19T10:00:00.000Z',
      lastQueriedAt: null,
      retryCount: 0,
      lastErrorCode: null,
      lastErrorMsg: null,
      rawResponse: null,
      recordedAt: '2026-12-19T09:00:00.000Z',
    };
    expect(ProfitSharingOrderSchema.safeParse(order).success).toBe(true);
    expect(ProfitSharingOrderSchema.safeParse({ ...order, payeeSubMchid: null }).success).toBe(
      true,
    );
    expect(ProfitSharingOrderSchema.safeParse({ ...order, status: 'BAD' }).success).toBe(false);
    expect(ProfitSharingOrderListQuerySchema.safeParse({ status: 'FAILED' }).success).toBe(true);
    expect(ProfitSharingOrderListQuerySchema.safeParse({ status: 'BAD' }).success).toBe(false);
    expect(ProfitSharingReturnListQuerySchema.safeParse({ page: 1, pageSize: 20 }).success).toBe(
      true,
    );
    expect(ProfitSharingBillListQuerySchema.safeParse({ billDateFrom: '2026-12-01' }).success).toBe(
      true,
    );
    expect(ProfitSharingEngineStatusSchema.safeParse({}).success).toBe(false);
  });
});

describe('收款方语义契约（第 4 步批 4B）', () => {
  it('payeeType 枚举仅 BRAND/STORE', () => {
    expect(ProfitSharingPayeeTypeSchema.safeParse('BRAND').success).toBe(true);
    expect(ProfitSharingPayeeTypeSchema.safeParse('STORE').success).toBe(true);
    expect(ProfitSharingPayeeTypeSchema.safeParse('DEALER').success).toBe(false);
  });

  it('记账流水 DTO 带 payeeType（存量默认 BRAND）', () => {
    const ledger = {
      id: 'l1',
      orderId: 'o1',
      orderNo: 'WS1',
      source: 'MINIAPP',
      calcBaseFen: 10000,
      payeeType: 'STORE',
      dealerRateBps: 2000,
      dealerAmountFen: 2000,
      storeRateBps: 0,
      storeAmountFen: 5000,
      beauticianRateBps: 0,
      beauticianAmountFen: 0,
      beauticianExternalId: null,
      brandAmountFen: 3000,
      dealerExternalId: 201,
      storeExternalId: 101,
      storeId: 'store1',
      dealerId: 'dl1',
      dealerMerchantId: 'dm1',
      storeMerchantId: 'sm1',
      status: 'PENDING',
      settledAt: null,
      settledBy: null,
      settleNote: null,
      ruleSnapshot: null,
      recordedAt: '2026-12-19T09:00:00.000Z',
      updatedAt: '2026-12-19T09:00:00.000Z',
      dealerSettleState: 'PENDING',
      storeSettleState: 'PENDING',
      beauticianSettleState: 'PENDING',
      dealerBatchNo: null,
      storeBatchNo: null,
      beauticianBatchNo: null,
    };
    expect(ProfitSharingLedgerSchema.safeParse(ledger).success).toBe(true);
    expect(ProfitSharingLedgerSchema.safeParse({ ...ledger, payeeType: 'BAD' }).success).toBe(
      false,
    );
  });

  it('记账流水 DTO 带美容师三列（比例/应结/外部 ID）', () => {
    const ledger = {
      id: 'l1',
      orderId: 'o1',
      orderNo: 'WS1',
      source: 'MINIAPP',
      calcBaseFen: 10000,
      payeeType: 'BRAND',
      dealerRateBps: 1000,
      dealerAmountFen: 1000,
      storeRateBps: 500,
      storeAmountFen: 500,
      beauticianRateBps: 300,
      beauticianAmountFen: 300,
      beauticianExternalId: 301,
      brandAmountFen: 8200,
      dealerExternalId: 201,
      storeExternalId: 101,
      storeId: 'store1',
      dealerId: 'dl1',
      dealerMerchantId: 'dm1',
      storeMerchantId: 'sm1',
      status: 'PENDING',
      settledAt: null,
      settledBy: null,
      settleNote: null,
      ruleSnapshot: null,
      recordedAt: '2026-12-19T09:00:00.000Z',
      updatedAt: '2026-12-19T09:00:00.000Z',
      dealerSettleState: 'PENDING',
      storeSettleState: 'PENDING',
      beauticianSettleState: 'PENDING',
      dealerBatchNo: null,
      storeBatchNo: null,
      beauticianBatchNo: null,
    };
    expect(ProfitSharingLedgerSchema.safeParse(ledger).success).toBe(true);
    expect(
      ProfitSharingLedgerSchema.safeParse({ ...ledger, beauticianExternalId: null }).success,
    ).toBe(true);
    // 名称字段可选：缺省（列表不返回）与显式 null/字符串均合法
    expect(
      ProfitSharingLedgerSchema.safeParse({
        ...ledger,
        dealerName: '华东经销商',
        storeName: '滨江店',
        beauticianName: null,
      }).success,
    ).toBe(true);
  });
});

describe('分账规则类目改绑 categoryId 契约', () => {
  it('CATEGORY 规则接受 categoryId（可省略旧 category 文本）', () => {
    const parsed = CreateProfitSharingRuleSchema.parse({
      scope: 'CATEGORY',
      categoryId: 'pc_1',
      dealerRateBps: 100,
    });
    expect(parsed).toMatchObject({ scope: 'CATEGORY', categoryId: 'pc_1' });
  });

  it('CATEGORY 规则同时兼容旧 category 文本；两者都缺则拒绝', () => {
    expect(
      CreateProfitSharingRuleSchema.parse({
        scope: 'CATEGORY',
        category: '精华',
        dealerRateBps: 100,
      }),
    ).toMatchObject({ scope: 'CATEGORY', category: '精华' });
    expect(() =>
      CreateProfitSharingRuleSchema.parse({ scope: 'CATEGORY', dealerRateBps: 100 }),
    ).toThrow(/类目/);
  });

  it('PRODUCT 规则不接受 categoryId；DEFAULT 规则不接受 categoryId', () => {
    expect(() =>
      CreateProfitSharingRuleSchema.parse({
        scope: 'PRODUCT',
        productId: 'p1',
        categoryId: 'pc_1',
        dealerRateBps: 100,
      }),
    ).toThrow();
    expect(() =>
      CreateProfitSharingRuleSchema.parse({
        scope: 'DEFAULT',
        categoryId: 'pc_1',
        dealerRateBps: 100,
      }),
    ).toThrow();
  });
});

describe('手动分账批次契约', () => {
  it('PROFIT_SHARING_AUTO_EXECUTE 常量：键名与默认 false', () => {
    expect(PROFIT_SHARING_AUTO_EXECUTE_KEY).toBe('PROFIT_SHARING_AUTO_EXECUTE');
    expect(PROFIT_SHARING_AUTO_EXECUTE_DEFAULT).toBe(false);
  });

  it('isSettlementImageUrl：仅接受 http(s) 绝对地址或站内相对路径', () => {
    expect(isSettlementImageUrl('https://cdn.example.com/a.jpg')).toBe(true);
    expect(isSettlementImageUrl('http://127.0.0.1:3030/uploads/a.png')).toBe(true);
    expect(isSettlementImageUrl('/uploads/settlement-invoices/a.webp')).toBe(true);
    expect(isSettlementImageUrl('ftp://x/a.jpg')).toBe(false);
    expect(isSettlementImageUrl('javascript:alert(1)')).toBe(false);
    expect(isSettlementImageUrl('')).toBe(false);
    expect(isSettlementImageUrl('https://')).toBe(false);
  });

  it('预览/创建批次：受益方仅 DEALER/STORE/BEAUTICIAN，periodStart 必须早于 periodEnd', () => {
    expect(
      PreviewSettlementBatchSchema.parse({ beneficiaryType: 'DEALER', beneficiaryKey: ' 201 ' }),
    ).toMatchObject({ beneficiaryKey: '201' });
    expect(() =>
      PreviewSettlementBatchSchema.parse({ beneficiaryType: 'BRAND', beneficiaryKey: '1' }),
    ).toThrow();
    expect(() =>
      PreviewSettlementBatchSchema.parse({ beneficiaryType: 'DEALER', beneficiaryKey: '  ' }),
    ).toThrow();
    expect(() =>
      CreateSettlementBatchSchema.parse({
        beneficiaryType: 'STORE',
        beneficiaryKey: 'store1',
        periodStart: '2026-12-02T00:00:00Z',
        periodEnd: '2026-12-01T00:00:00Z',
      }),
    ).toThrow(/晚于/);
    expect(
      CreateSettlementBatchSchema.parse({
        beneficiaryType: 'STORE',
        beneficiaryKey: 'store1',
        ledgerIds: ['l1', 'l2'],
      }),
    ).toMatchObject({ ledgerIds: ['l1', 'l2'] });
    expect(() =>
      CreateSettlementBatchSchema.parse({
        beneficiaryType: 'STORE',
        beneficiaryKey: 'store1',
        ledgerIds: [],
      }),
    ).toThrow();
  });

  it('发票字段：发票号非空、金额正整数、1–5 张合法图片；staff 提交 schema 与管理端共用口径', () => {
    const base = {
      invoiceNo: 'FP-001',
      invoiceAmountFen: 1200,
      invoicedAt: '2026-12-27T00:00:00.000Z',
      invoiceImageUrls: ['https://cdn.example.com/1.jpg'],
    };
    expect(SubmitSettlementBatchInvoiceSchema.parse(base)).toMatchObject({
      invoiceNo: 'FP-001',
      invoiceAmountFen: 1200,
    });
    expect(UpdateSettlementBatchInvoiceSchema.parse({ id: 'b1', ...base })).toMatchObject({
      id: 'b1',
    });
    expect(() => SettlementBatchInvoiceFieldsSchema.parse({ ...base, invoiceNo: '' })).toThrow();
    expect(() =>
      SettlementBatchInvoiceFieldsSchema.parse({ ...base, invoiceAmountFen: 0 }),
    ).toThrow();
    expect(() =>
      SettlementBatchInvoiceFieldsSchema.parse({ ...base, invoiceAmountFen: 1.5 }),
    ).toThrow();
    expect(() =>
      SettlementBatchInvoiceFieldsSchema.parse({ ...base, invoiceImageUrls: [] }),
    ).toThrow(/至少/);
    expect(() =>
      SettlementBatchInvoiceFieldsSchema.parse({
        ...base,
        invoiceImageUrls: Array.from({ length: 6 }, (_, i) => `https://x.com/${i}.jpg`),
      }),
    ).toThrow(/最多/);
    expect(() =>
      SettlementBatchInvoiceFieldsSchema.parse({
        ...base,
        invoiceImageUrls: ['data:image/png;base64,xx'],
      }),
    ).toThrow();
  });

  it('放行/取消/员工列表查询 schema 边界', () => {
    expect(
      ReleaseSettlementBatchSchema.parse({
        id: 'b1',
        method: 'OFFLINE',
        settleNote: '打款',
        voucherImageUrls: ['/uploads/v.jpg'],
      }),
    ).toMatchObject({ id: 'b1', method: 'OFFLINE', settleNote: '打款' });
    expect(() => ReleaseSettlementBatchSchema.parse({ id: 'b1', method: 'CASH' })).toThrow();
    expect(() =>
      ReleaseSettlementBatchesSchema.parse({ ids: [], method: 'WX_PROFIT_SHARING' }),
    ).toThrow(/至少/);
    expect(
      ReleaseSettlementBatchesSchema.parse({ ids: ['b1', 'b2'], method: 'WX_PROFIT_SHARING' }),
    ).toMatchObject({ ids: ['b1', 'b2'] });
    expect(CancelSettlementBatchSchema.parse({ id: 'b1' })).toMatchObject({ id: 'b1' });
    expect(
      StaffSettlementBatchListQuerySchema.parse({ status: 'DRAFT', page: '2', pageSize: '10' }),
    ).toEqual({ status: 'DRAFT', page: 2, pageSize: 10 });
    expect(StaffSettlementBatchListQuerySchema.parse(undefined)).toBeUndefined();
  });

  it('ProfitSharingBatchSchema 输出 DTO：日期为 ISO 字符串，图片数组非 null', () => {
    const view = ProfitSharingBatchSchema.parse({
      id: 'b1',
      batchNo: 'PB20261227-0001',
      beneficiaryType: 'DEALER',
      beneficiaryKey: '201',
      beneficiaryName: '华东经销商',
      periodStart: null,
      periodEnd: null,
      orderCount: 1,
      totalAmountFen: 1000,
      status: 'DRAFT',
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
      createdById: null,
      createdByName: null,
      createdAt: '2026-12-27T00:00:00.000Z',
      updatedAt: '2026-12-27T00:00:00.000Z',
    });
    expect(view.status).toBe('DRAFT');
    expect(view.invoiceImageUrls).toEqual([]);
  });
});

describe('员工端分账明细列表契约', () => {
  it('query 缺省字段可不传（service 兜底 ALL/1/20）；coerce 字符串数字；上限 50', () => {
    expect(StaffSettlementLedgerListQuerySchema.parse({})).toEqual({});
    expect(
      StaffSettlementLedgerListQuerySchema.parse({
        status: 'IN_BATCH',
        page: '2',
        pageSize: '50',
      }),
    ).toEqual({ status: 'IN_BATCH', page: 2, pageSize: 50 });
    expect(StaffSettlementLedgerListQuerySchema.parse(undefined)).toBeUndefined();
  });

  it('query 非法 status / page / pageSize > 50 被拒绝', () => {
    expect(StaffSettlementLedgerListQuerySchema.safeParse({ status: 'UNKNOWN' }).success).toBe(
      false,
    );
    expect(StaffSettlementLedgerListQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    expect(StaffSettlementLedgerListQuerySchema.safeParse({ pageSize: '51' }).success).toBe(false);
  });

  it('item schema 含 shareBatchId / orderStatus，list result 含 summary', () => {
    const item = {
      id: 'l1',
      orderNo: 'WS20261227A',
      source: 'MINIAPP',
      status: 'PENDING',
      calcBaseFen: 10000,
      dealerRateBps: 1000,
      dealerAmountFen: 1000,
      storeRateBps: 500,
      storeAmountFen: 500,
      beauticianRateBps: 0,
      beauticianAmountFen: 0,
      brandAmountFen: 8500,
      dealerName: '华东经销商',
      storeName: '滨江店',
      beauticianName: null,
      recordedAt: '2026-12-27T00:00:00.000Z',
      settledAt: null,
      settleNote: null,
      viewerRole: 'DEALER',
      viewerAmountFen: 1000,
      shareSettleState: 'IN_BATCH',
      shareBatchNo: 'PB20261227-0001',
      shareBatchId: 'b1',
      orderStatus: 'FINISHED',
    };
    expect(StaffSettlementLedgerItemSchema.parse(item)).toEqual(item);
    expect(
      StaffSettlementLedgerItemSchema.parse({ ...item, shareBatchId: null, orderStatus: null }),
    ).toMatchObject({ shareBatchId: null, orderStatus: null });
    expect(
      StaffSettlementLedgerItemSchema.safeParse({ ...item, shareBatchId: undefined }).success,
    ).toBe(false);

    const result = {
      list: [item],
      total: 1,
      page: 1,
      pageSize: 20,
      summary: {
        pendingAmountFen: 0,
        inBatchAmountFen: 1000,
        settledAmountFen: 0,
        pendingOrderCount: 1,
      },
    };
    expect(StaffSettlementLedgerListResultSchema.parse(result)).toEqual(result);
  });
});

describe('分账手续费契约（PROFIT_SHARING_FEE_BPS）', () => {
  it('常量口径：键名 / 默认 60 / 上限 10000', () => {
    expect(PROFIT_SHARING_FEE_BPS_KEY).toBe('PROFIT_SHARING_FEE_BPS');
    expect(PROFIT_SHARING_FEE_BPS_DEFAULT).toBe(60);
    expect(PROFIT_SHARING_FEE_BPS_MAX).toBe(10000);
  });

  it('normalizeFeeRateBps：缺省/非法回退 0；取整；截断上限', () => {
    expect(normalizeFeeRateBps(undefined)).toBe(0);
    expect(normalizeFeeRateBps(null)).toBe(0);
    expect(normalizeFeeRateBps('')).toBe(0);
    expect(normalizeFeeRateBps(0)).toBe(0);
    expect(normalizeFeeRateBps(60)).toBe(60);
    expect(normalizeFeeRateBps('60')).toBe(60);
    expect(normalizeFeeRateBps(60.9)).toBe(60);
    expect(normalizeFeeRateBps(-5)).toBe(0);
    expect(normalizeFeeRateBps('abc')).toBe(0);
    expect(normalizeFeeRateBps(20000)).toBe(10000);
  });

  it('ProfitSharingLedgerSchema 兼容存量数据（手续费字段可缺省）并接受新字段', () => {
    const ledger = {
      id: 'l1',
      orderId: 'o1',
      orderNo: 'WS1',
      source: 'MINIAPP',
      calcBaseFen: 10000,
      payeeType: 'BRAND',
      dealerRateBps: 1000,
      dealerAmountFen: 1000,
      storeRateBps: 500,
      storeAmountFen: 500,
      beauticianRateBps: 0,
      beauticianAmountFen: 0,
      brandAmountFen: 8500,
      dealerExternalId: null,
      storeExternalId: null,
      beauticianExternalId: null,
      storeId: null,
      dealerId: null,
      dealerMerchantId: null,
      storeMerchantId: null,
      status: 'PENDING',
      settledAt: null,
      settledBy: null,
      settleNote: null,
      ruleSnapshot: null,
      recordedAt: '2026-12-19T09:00:00.000Z',
      updatedAt: '2026-12-19T09:00:00.000Z',
      dealerSettleState: 'PENDING',
      storeSettleState: 'PENDING',
      beauticianSettleState: 'PENDING',
      dealerBatchNo: null,
      storeBatchNo: null,
      beauticianBatchNo: null,
    };
    // 旧数据缺省手续费字段仍可解析
    expect(ProfitSharingLedgerSchema.safeParse(ledger).success).toBe(true);
    // 新数据带手续费字段
    expect(
      ProfitSharingLedgerSchema.safeParse({
        ...ledger,
        feeRateBps: 60,
        feeAmountFen: 60,
        distributableBaseFen: 9940,
      }).success,
    ).toBe(true);
  });
});
