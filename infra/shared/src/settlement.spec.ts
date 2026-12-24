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
  PROFIT_SHARING_ENABLED_KEY,
  PROFIT_SHARING_MAX_RETRY_DEFAULT,
  PROFIT_SHARING_MAX_RETRY_KEY,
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
} from './settlement.js';

describe('分账规则契约', () => {
  it('常量口径：上限键与默认 5000', () => {
    expect(PROFIT_SHARING_CAP_BPS_KEY).toBe('PROFIT_SHARING_CAP_BPS');
    expect(PROFIT_SHARING_CAP_BPS_DEFAULT).toBe(5000);
  });

  it('DEFAULT 规则接受空维度，四列比例缺省 0', () => {
    const parsed = CreateProfitSharingRuleSchema.parse({
      scope: 'DEFAULT',
      dealerRateBps: 1000,
    });
    expect(parsed).toMatchObject({
      dealerRateBps: 1000,
      storeRateBps: 0,
      beauticianRateBps: 0,
      brandRateBps: 0,
    });
  });

  it('一条规则可同时带四列比例，合计 ≤ 10000 放行', () => {
    const parsed = CreateProfitSharingRuleSchema.parse({
      scope: 'DEFAULT',
      dealerRateBps: 2000,
      storeRateBps: 3000,
      beauticianRateBps: 2000,
      brandRateBps: 3000,
    });
    expect(parsed).toMatchObject({
      dealerRateBps: 2000,
      storeRateBps: 3000,
      beauticianRateBps: 2000,
      brandRateBps: 3000,
    });
  });

  it('四列合计 > 10000 被拒绝', () => {
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        scope: 'DEFAULT',
        dealerRateBps: 3001,
        storeRateBps: 3000,
        beauticianRateBps: 2000,
        brandRateBps: 2000,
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
    };
    expect(ProfitSharingLedgerSchema.safeParse(ledger).success).toBe(true);
    expect(
      ProfitSharingLedgerSchema.safeParse({ ...ledger, beauticianExternalId: null }).success,
    ).toBe(true);
  });
});
