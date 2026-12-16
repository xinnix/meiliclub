import { describe, expect, it } from 'vitest';
import {
  CreateProfitSharingRuleSchema,
  GenerateSettlementStatementsSchema,
  PROFIT_SHARING_CAP_BPS_DEFAULT,
  PROFIT_SHARING_CAP_BPS_KEY,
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
