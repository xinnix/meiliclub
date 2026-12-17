import { describe, expect, it } from 'vitest';
import {
  decidePayeeSubMchid,
  isCallbackSubMchidAllowed,
  normalizeCollectMode,
} from './payee-routing';

const BRAND_MCH = '1900000100';
const STORE_MCH = '1900000888';

describe('normalizeCollectMode', () => {
  it('默认 BRAND，仅显式 STORE 生效', () => {
    expect(normalizeCollectMode(undefined)).toBe('BRAND');
    expect(normalizeCollectMode('')).toBe('BRAND');
    expect(normalizeCollectMode('brand')).toBe('BRAND');
    expect(normalizeCollectMode('STORE')).toBe('STORE');
    expect(normalizeCollectMode(' store ')).toBe('STORE');
    expect(normalizeCollectMode('unknown')).toBe('BRAND');
  });
});

describe('decidePayeeSubMchid 订单级收款方路由', () => {
  it('BRAND（默认）：partner 模式收款方为品牌 WX_PAY_SUB_MCH_ID', () => {
    const res = decidePayeeSubMchid({
      payMode: 'partner',
      collectMode: undefined,
      brandSubMchid: BRAND_MCH,
      attributionStoreKey: 'store_1',
      store: { merchant: { subMchid: STORE_MCH, isDirectOperated: false } },
    });
    expect(res).toEqual({ subMchid: BRAND_MCH, source: 'BRAND', reason: 'BRAND_MODE' });
  });

  it('STORE + 独立门店有商户号：门店商户号收款', () => {
    const res = decidePayeeSubMchid({
      payMode: 'partner',
      collectMode: 'STORE',
      brandSubMchid: BRAND_MCH,
      attributionStoreKey: 'store_1',
      store: { merchant: { subMchid: STORE_MCH, isDirectOperated: false } },
    });
    expect(res).toEqual({ subMchid: STORE_MCH, source: 'STORE', reason: 'STORE_PAYEE' });
  });

  it('STORE + 直营同主体店：回落品牌户并记 info', () => {
    const res = decidePayeeSubMchid({
      payMode: 'partner',
      collectMode: 'STORE',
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

  it('STORE + 无门店归属：回落品牌户并记 info', () => {
    const res = decidePayeeSubMchid({
      payMode: 'partner',
      collectMode: 'STORE',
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

  it('STORE + 归属门店但 Merchant 缺 subMchid：回落品牌户并告警', () => {
    const res = decidePayeeSubMchid({
      payMode: 'partner',
      collectMode: 'STORE',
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

  it('STORE + 归属门店但无 Merchant 记录：回落品牌户并告警', () => {
    const res = decidePayeeSubMchid({
      payMode: 'partner',
      collectMode: 'STORE',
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

  it('STORE 但 WX_PAY_MODE≠partner：按 BRAND 处理并告警', () => {
    const res = decidePayeeSubMchid({
      payMode: 'direct',
      collectMode: 'STORE',
      brandSubMchid: BRAND_MCH,
      attributionStoreKey: 'store_1',
      store: { merchant: { subMchid: STORE_MCH, isDirectOperated: false } },
    });
    expect(res).toEqual({
      subMchid: null,
      source: 'DIRECT',
      reason: 'COLLECT_MODE_NOT_PARTNER',
      logLevel: 'warn',
    });
  });

  it('direct 模式 BRAND：恒为 null（零变化）', () => {
    const res = decidePayeeSubMchid({
      payMode: 'direct',
      collectMode: 'BRAND',
      brandSubMchid: BRAND_MCH,
    });
    expect(res).toEqual({ subMchid: null, source: 'DIRECT', reason: 'DIRECT' });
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
