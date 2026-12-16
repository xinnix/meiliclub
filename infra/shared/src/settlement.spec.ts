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
  ProfitSharingBillListQuerySchema,
  ProfitSharingBillStatusSchema,
  ProfitSharingEngineStatusSchema,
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

  it('DEFAULT 规则接受空维度', () => {
    const parsed = CreateProfitSharingRuleSchema.parse({
      beneficiary: 'DEALER',
      scope: 'DEFAULT',
      rateBps: 1000,
    });
    expect(parsed).toMatchObject({ rateBps: 1000 });
  });

  it('CATEGORY 必须有类目且不能带 productId', () => {
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        beneficiary: 'STORE',
        scope: 'CATEGORY',
        rateBps: 500,
      }).success,
    ).toBe(false);
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        beneficiary: 'STORE',
        scope: 'CATEGORY',
        category: '精华',
        rateBps: 500,
      }).success,
    ).toBe(true);
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        beneficiary: 'STORE',
        scope: 'CATEGORY',
        category: '精华',
        productId: 'p1',
        rateBps: 500,
      }).success,
    ).toBe(false);
  });

  it('PRODUCT 必须有 productId；rateBps 0–5000 整数', () => {
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        beneficiary: 'DEALER',
        scope: 'PRODUCT',
        rateBps: 100,
      }).success,
    ).toBe(false);
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        beneficiary: 'DEALER',
        scope: 'PRODUCT',
        productId: 'p1',
        rateBps: 5001,
      }).success,
    ).toBe(false);
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        beneficiary: 'DEALER',
        scope: 'PRODUCT',
        productId: 'p1',
        rateBps: 12.5,
      }).success,
    ).toBe(false);
  });

  it('生效截止早于起始被拒绝', () => {
    expect(
      CreateProfitSharingRuleSchema.safeParse({
        beneficiary: 'DEALER',
        scope: 'DEFAULT',
        rateBps: 100,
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
