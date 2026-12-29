import { describe, expect, it } from 'vitest';
import {
  decidePayeeSubMchid,
  isCallbackSubMchidAllowed,
  normalizeRulePayeeType,
} from './payee-routing';

const BRAND_MCH = '1900000100';
const STORE_MCH = '1900000888';

describe('normalizeRulePayeeType', () => {
  it('仅显式 BRAND / STORE 生效，未命中/空/非法一律 null（调用方按 BRAND 处理）', () => {
    expect(normalizeRulePayeeType(undefined)).toBeNull();
    expect(normalizeRulePayeeType(null)).toBeNull();
    expect(normalizeRulePayeeType('')).toBeNull();
    expect(normalizeRulePayeeType('unknown')).toBeNull();
    expect(normalizeRulePayeeType('brand')).toBe('BRAND');
    expect(normalizeRulePayeeType('BRAND')).toBe('BRAND');
    expect(normalizeRulePayeeType('STORE')).toBe('STORE');
    expect(normalizeRulePayeeType(' store ')).toBe('STORE');
  });
});

describe('decidePayeeSubMchid 订单级收款方路由（规则驱动）', () => {
  it('规则 BRAND / 未命中规则（null）：partner 模式收款方为品牌 WX_PAY_SUB_MCH_ID', () => {
    for (const rulePayeeType of [undefined, null, 'BRAND'] as const) {
      const res = decidePayeeSubMchid({
        payMode: 'partner',
        rulePayeeType,
        brandSubMchid: BRAND_MCH,
        attributionStoreKey: 'store_1',
        store: { merchant: { subMchid: STORE_MCH, isDirectOperated: false } },
      });
      expect(res).toEqual({ subMchid: BRAND_MCH, source: 'BRAND', reason: 'BRAND_RULE' });
    }
  });

  it('规则 STORE + 独立门店有商户号：门店商户号收款', () => {
    const res = decidePayeeSubMchid({
      payMode: 'partner',
      rulePayeeType: 'STORE',
      brandSubMchid: BRAND_MCH,
      attributionStoreKey: 'store_1',
      store: { merchant: { subMchid: STORE_MCH, isDirectOperated: false } },
    });
    expect(res).toEqual({ subMchid: STORE_MCH, source: 'STORE', reason: 'STORE_PAYEE' });
  });

  it('规则 STORE + 直营同主体店：回落品牌户并记 info', () => {
    const res = decidePayeeSubMchid({
      payMode: 'partner',
      rulePayeeType: 'STORE',
      brandSubMchid: BRAND_MCH,
      attributionStoreKey: 'store_2',
      store: { merchant: { subMchid: STORE_MCH, isDirectOperated: true } },
    });
    expect(res).toEqual({
      subMchid: BRAND_MCH,
      source: 'BRAND',
      reason: 'DIRECT_OPERATED',
      logLevel: 'info',
    });
  });

  it('规则 STORE + 无门店归属：回落品牌户并记 info', () => {
    const res = decidePayeeSubMchid({
      payMode: 'partner',
      rulePayeeType: 'STORE',
      brandSubMchid: BRAND_MCH,
      attributionStoreKey: null,
      store: null,
    });
    expect(res).toEqual({
      subMchid: BRAND_MCH,
      source: 'BRAND',
      reason: 'NO_STORE',
      logLevel: 'info',
    });
  });

  it('规则 STORE + 归属门店但 Merchant 缺 subMchid：回落品牌户并告警', () => {
    const res = decidePayeeSubMchid({
      payMode: 'partner',
      rulePayeeType: 'STORE',
      brandSubMchid: BRAND_MCH,
      attributionStoreKey: 'store_3',
      store: { merchant: { subMchid: null, isDirectOperated: false } },
    });
    expect(res).toEqual({
      subMchid: BRAND_MCH,
      source: 'BRAND',
      reason: 'STORE_MERCHANT_MISSING',
      logLevel: 'warn',
    });
  });

  it('规则 STORE + 归属门店但无 Merchant 记录：回落品牌户并告警', () => {
    const res = decidePayeeSubMchid({
      payMode: 'partner',
      rulePayeeType: 'STORE',
      brandSubMchid: BRAND_MCH,
      attributionStoreKey: 'store_4',
      store: { merchant: null },
    });
    expect(res).toEqual({
      subMchid: BRAND_MCH,
      source: 'BRAND',
      reason: 'STORE_MERCHANT_MISSING',
      logLevel: 'warn',
    });
  });

  it('普通服务商分账（brandSharingEnabled=false）：规则 STORE 忽略门店收款，回落品牌子商户并告警', () => {
    const res = decidePayeeSubMchid({
      payMode: 'partner',
      rulePayeeType: 'STORE',
      brandSubMchid: BRAND_MCH,
      attributionStoreKey: 'store_1',
      store: { merchant: { subMchid: STORE_MCH, isDirectOperated: false } },
      brandSharingEnabled: false,
    });
    expect(res).toEqual({
      subMchid: BRAND_MCH,
      source: 'BRAND',
      reason: 'BRAND_SHARING_DISABLED',
      logLevel: 'warn',
    });
  });

  it('规则 STORE 但 WX_PAY_MODE≠partner：direct 零变化返回 null 并告警', () => {
    const res = decidePayeeSubMchid({
      payMode: 'direct',
      rulePayeeType: 'STORE',
      brandSubMchid: BRAND_MCH,
      attributionStoreKey: 'store_1',
      store: { merchant: { subMchid: STORE_MCH, isDirectOperated: false } },
    });
    expect(res).toEqual({
      subMchid: null,
      source: 'DIRECT',
      reason: 'RULE_NOT_PARTNER',
      logLevel: 'warn',
    });
  });

  it('direct 模式 BRAND / 未命中规则：恒为 null（零变化）', () => {
    for (const rulePayeeType of [undefined, null, 'BRAND'] as const) {
      const res = decidePayeeSubMchid({
        payMode: 'direct',
        rulePayeeType,
        brandSubMchid: BRAND_MCH,
      });
      expect(res).toEqual({ subMchid: null, source: 'DIRECT', reason: 'DIRECT' });
    }
  });
});

describe('isCallbackSubMchidAllowed 回调权威核验', () => {
  it('无回调 sub_mchid（直连）直接放行', () => {
    expect(isCallbackSubMchidAllowed({ callbackSubMchid: undefined })).toBe(true);
    expect(isCallbackSubMchidAllowed({ callbackSubMchid: '' })).toBe(true);
  });

  it('订单快照一致放行、不一致拒绝', () => {
    expect(
      isCallbackSubMchidAllowed({
        callbackSubMchid: STORE_MCH,
        orderSnapshotSubMchid: STORE_MCH,
        brandSubMchid: BRAND_MCH,
      }),
    ).toBe(true);
    expect(
      isCallbackSubMchidAllowed({
        callbackSubMchid: BRAND_MCH,
        orderSnapshotSubMchid: STORE_MCH,
        brandSubMchid: BRAND_MCH,
      }),
    ).toBe(false);
  });

  it('快照为空：仅允许品牌主商户号或归属门店 Merchant 的 subMchid', () => {
    expect(
      isCallbackSubMchidAllowed({
        callbackSubMchid: BRAND_MCH,
        orderSnapshotSubMchid: null,
        brandSubMchid: BRAND_MCH,
      }),
    ).toBe(true);
    expect(
      isCallbackSubMchidAllowed({
        callbackSubMchid: STORE_MCH,
        orderSnapshotSubMchid: null,
        brandSubMchid: BRAND_MCH,
        storeMerchantSubMchid: STORE_MCH,
      }),
    ).toBe(true);
    expect(
      isCallbackSubMchidAllowed({
        callbackSubMchid: '1900000999',
        orderSnapshotSubMchid: null,
        brandSubMchid: BRAND_MCH,
        storeMerchantSubMchid: STORE_MCH,
      }),
    ).toBe(false);
  });
});
