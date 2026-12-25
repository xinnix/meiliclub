import { describe, expect, it } from 'vitest';
import {
  bpsToPercent,
  bpsToPercentNumber,
  buildCsv,
  csvEscape,
  extractErrorMessage,
  fmtTime,
  fmtYuan,
  fmtYuanPlain,
  percentToBps,
  resolvePayeeSubMchid,
  resolvePayeeType,
  shortSha256,
  validateRuleRatePercent,
  validateRuleRatesPercent,
} from './utils';

describe('分账金额与比例换算', () => {
  it('分 → 元展示（两位小数 + 千分位）', () => {
    expect(fmtYuan(0)).toBe('¥0.00');
    expect(fmtYuan(123456)).toBe('¥1,234.56');
    expect(fmtYuan(-50)).toBe('-¥0.50');
    expect(fmtYuan(null)).toBe('—');
  });

  it('CSV 金额为纯数字元', () => {
    expect(fmtYuanPlain(123456)).toBe('1234.56');
    expect(fmtYuanPlain(0)).toBe('0.00');
    expect(fmtYuanPlain(null)).toBe('');
  });

  it('bps ↔ 百分比互转', () => {
    expect(bpsToPercent(5000)).toBe('50%');
    expect(bpsToPercent(1250)).toBe('12.5%');
    expect(bpsToPercent(333)).toBe('3.33%');
    expect(bpsToPercent(0)).toBe('0%');
    expect(bpsToPercent(null)).toBe('—');
    expect(bpsToPercentNumber(1250)).toBe(12.5);
    expect(percentToBps(12.5)).toBe(1250);
    expect(percentToBps(0.1)).toBe(10);
    expect(percentToBps(33.333)).toBe(3333);
  });

  it('规则比例校验：收款方列不参与；其余各列 ≤ min(cap,5000)，非余款方合计 ≤ cap', () => {
    // BRAND：品牌列不参与（即使非 0/超限也不报错），校验 经销商+门店+美容师
    expect(
      validateRuleRatesPercent('BRAND', { dealer: 20, store: 10, beautician: 5, brand: 60 }, 5000),
    ).toBeNull();
    expect(
      validateRuleRatesPercent('BRAND', { dealer: 20, store: 10, beautician: 0, brand: 30 }, 5000),
    ).toBeNull();
    expect(
      validateRuleRatesPercent('BRAND', { dealer: 50, store: 0, beautician: 0, brand: 0 }, 5000),
    ).toBeNull();
    expect(
      validateRuleRatesPercent('BRAND', { dealer: 50.01, store: 0, beautician: 0, brand: 0 }, 5000),
    ).toBe('经销商比例 5001 bps 超过上限 5000 bps');
    expect(
      validateRuleRatesPercent('BRAND', { dealer: 0, store: 0, beautician: 40.01, brand: 0 }, 4000),
    ).toBe('美容师比例 4001 bps 超过上限 4000 bps');
    // STORE：门店列不参与；品牌列参与
    expect(
      validateRuleRatesPercent('STORE', { dealer: 10, store: 80, beautician: 5, brand: 60 }, 10000),
    ).toBe('品牌比例 6000 bps 超过上限 5000 bps');
    expect(
      validateRuleRatesPercent('STORE', { dealer: 10, store: 80, beautician: 5, brand: 30 }, 5000),
    ).toBeNull();
    // 非余款方合计超 cap（默认 50%）：BRAND 卡经销商+门店+美容师
    expect(
      validateRuleRatesPercent(
        'BRAND',
        { dealer: 30, store: 30, beautician: 10.01, brand: 30 },
        5000,
      ),
    ).toBe(
      '品牌收款规则非余款方比例合计 7001 bps（经销商 3000 + 门店 3000 + 美容师 1001）超过上限 5000 bps',
    );
    // STORE 卡品牌+经销商+美容师
    expect(
      validateRuleRatesPercent(
        'STORE',
        { dealer: 30, store: 0, beautician: 0, brand: 25.01 },
        5000,
      ),
    ).toBe(
      '门店收款规则非余款方比例合计 5501 bps（品牌 2501 + 经销商 3000 + 美容师 0）超过上限 5000 bps',
    );
    expect(
      validateRuleRatesPercent('BRAND', { dealer: -1, store: 0, beautician: 0, brand: 0 }, 5000),
    ).toBe('经销商比例不能小于 0');
    expect(
      validateRuleRatesPercent('BRAND', { dealer: NaN, store: 0, beautician: 0, brand: 0 }, 5000),
    ).toBe('请输入经销商分账比例');
  });

  it('比例校验：超上限/负数/空值', () => {
    expect(validateRuleRatePercent(10, 5000)).toBeNull();
    expect(validateRuleRatePercent(50, 5000)).toBeNull();
    expect(validateRuleRatePercent(50.01, 5000)).toBe('分账比例 5001 bps 超过上限 5000 bps');
    expect(validateRuleRatePercent(40, 4000)).toBeNull();
    expect(validateRuleRatePercent(40.01, 4000)).toBe('分账比例 4001 bps 超过上限 4000 bps');
    // 即使 cap 调高，单条硬上限仍是 50%
    expect(validateRuleRatePercent(60, 10000)).toBe('分账比例 6000 bps 超过上限 5000 bps');
    expect(validateRuleRatePercent(-1, 5000)).toBe('比例不能小于 0');
    expect(validateRuleRatePercent(null, 5000)).toBe('请输入分账比例');
  });
});

describe('收款方推导与回落', () => {
  it('payeeSubMchid 为空或等于品牌主商户号 → 品牌收款，否则门店收款', () => {
    expect(resolvePayeeType(null, '1900000109')).toBe('BRAND');
    expect(resolvePayeeType(undefined, '1900000109')).toBe('BRAND');
    expect(resolvePayeeType('1900000109', '1900000109')).toBe('BRAND');
    expect(resolvePayeeType('1900000888', '1900000109')).toBe('STORE');
  });

  it('payeeSubMchid 为空时回落 brandMchid 并标注品牌主商户号', () => {
    expect(resolvePayeeSubMchid('1900000888', '1900000109')).toEqual({
      mchid: '1900000888',
      isBrandFallback: false,
    });
    expect(resolvePayeeSubMchid(null, '1900000109')).toEqual({
      mchid: '1900000109',
      isBrandFallback: true,
    });
    expect(resolvePayeeSubMchid(undefined, null)).toEqual({
      mchid: '—',
      isBrandFallback: true,
    });
  });
});

describe('CSV 生成', () => {
  it('带 UTF-8 BOM、中文表头、CRLF 换行', () => {
    const csv = buildCsv(['订单号', '应结(元)'], [['ORD001', '12.50']]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toBe('﻿订单号,应结(元)\r\nORD001,12.50');
  });

  it('转义逗号、引号、换行与空值', () => {
    expect(csvEscape('普通')).toBe('普通');
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(csvEscape('line1\nline2')).toBe('"line1\nline2"');
    expect(csvEscape(null)).toBe('');
    expect(csvEscape(undefined)).toBe('');
    expect(csvEscape(0)).toBe('0');
  });
});

describe('账单 sha256 摘要', () => {
  it('长哈希取前 8 + 后 6，短值/空值原样', () => {
    expect(shortSha256('abcdef1234567890abcdef1234567890abcdef12')).toBe('abcdef12…cdef12');
    expect(shortSha256('abc123')).toBe('abc123');
    expect(shortSha256(null)).toBe('—');
    expect(shortSha256('')).toBe('—');
  });
});

describe('时间与错误提取', () => {
  it('空时间展示为 —，非法时间不抛错', () => {
    expect(fmtTime(null)).toBe('—');
    expect(fmtTime('')).toBe('—');
    expect(fmtTime('not-a-date')).toBe('—');
    expect(fmtTime(new Date('2026-12-16T10:00:00+08:00'))).toMatch(/2026/);
  });

  it('后端错误文案原样提取', () => {
    expect(
      extractErrorMessage(new Error('同维度受益方比例合计 6000 bps 超过上限 5000 bps'), '失败'),
    ).toBe('同维度受益方比例合计 6000 bps 超过上限 5000 bps');
    expect(extractErrorMessage({ message: 'ERR' }, '失败')).toBe('ERR');
    expect(extractErrorMessage({}, '失败')).toBe('失败');
    expect(extractErrorMessage(null, '失败')).toBe('失败');
  });
});
