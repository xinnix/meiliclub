import { describe, expect, it } from 'vitest';
import {
  buildDayBuckets,
  isIsoDate,
  localDayKey,
  resolveCustomRange,
  resolveTimeRange,
} from './format';
import { normalizeTimeInput } from './sales.tools';

/**
 * 自定义时间区间（跨月/指定月份）的边界测试。
 * 这批用例守的是「服务端算时间、LLM 不算术」的口径：
 * 含首尾语义、闰年、跨年进位、单日、非法日期、跨度护栏。
 */
describe('resolveCustomRange + buildDayBuckets', () => {
  it('6/1~6/30 → 30 天，首尾正确', () => {
    const { since, until } = resolveCustomRange({
      startDate: '2026-06-01',
      endDate: '2026-06-30',
    });
    const b = buildDayBuckets(since, until);
    expect(b).toHaveLength(30);
    expect(localDayKey(b[0])).toBe('2026-06-01');
    expect(localDayKey(b[29])).toBe('2026-06-30');
  });

  it('跨年 12/20~1/10 → 22 天含首尾（年末进位正确）', () => {
    const { since, until } = resolveCustomRange({
      startDate: '2025-12-20',
      endDate: '2026-01-10',
    });
    const b = buildDayBuckets(since, until);
    expect(b).toHaveLength(22);
    expect(localDayKey(b[0])).toBe('2025-12-20');
    expect(localDayKey(b[21])).toBe('2026-01-10');
  });

  it('闰年 2 月 = 29 天', () => {
    const { since, until } = resolveCustomRange({
      startDate: '2024-02-01',
      endDate: '2024-02-29',
    });
    expect(buildDayBuckets(since, until)).toHaveLength(29);
  });

  it('平年 2 月 = 28 天', () => {
    const { since, until } = resolveCustomRange({
      startDate: '2026-02-01',
      endDate: '2026-02-28',
    });
    expect(buildDayBuckets(since, until)).toHaveLength(28);
  });

  it('单日区间 = 1 桶（含首尾不退化为 0）', () => {
    const { since, until } = resolveCustomRange({
      startDate: '2026-06-15',
      endDate: '2026-06-15',
    });
    expect(buildDayBuckets(since, until)).toHaveLength(1);
  });

  it('结束早于开始被拒', () => {
    expect(() => resolveCustomRange({ startDate: '2026-06-30', endDate: '2026-06-01' })).toThrow(
      /不能早于/,
    );
  });

  it('日桶不含重复键（DST/进位不出错）', () => {
    const { since, until } = resolveCustomRange({
      startDate: '2026-03-01',
      endDate: '2026-03-31',
    });
    const keys = buildDayBuckets(since, until).map(localDayKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('isIsoDate 严格校验', () => {
  it('真实日期通过', () => {
    expect(isIsoDate('2026-06-01')).toBe(true);
    expect(isIsoDate('2024-02-29')).toBe(true);
  });

  it('不存在的日期被拒（不依赖 Date 宽松解析）', () => {
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('2026-13-01')).toBe(false);
    expect(isIsoDate('2026-00-10')).toBe(false);
    expect(isIsoDate('2025-02-29')).toBe(false);
  });

  it('格式不合规被拒', () => {
    expect(isIsoDate('2026-6-1')).toBe(false);
    expect(isIsoDate('2026/06/01')).toBe(false);
    expect(isIsoDate('')).toBe(false);
  });
});

describe('resolveTimeRange', () => {
  it('自定义区间 label 按含首尾天数措辞', () => {
    const r = resolveTimeRange({ startDate: '2026-06-01', endDate: '2026-06-30' });
    expect(r.label).toContain('30 天');
    expect(r.expression).toBe('2026-06-01~2026-06-30');
  });

  it('preset 走原有口径零变化', () => {
    const r = resolveTimeRange({ preset: '7d' });
    expect(r.label).toBe('近 7 天');
    expect(r.expression).toBe('7d');
  });

  it('跨度超 366 天拒绝（防一次性扫全库）', () => {
    expect(() => resolveTimeRange({ startDate: '2024-01-01', endDate: '2026-01-01' })).toThrow(
      /跨度/,
    );
  });

  it('365 天以内放行', () => {
    expect(() =>
      resolveTimeRange({ startDate: '2025-01-01', endDate: '2025-12-31' }),
    ).not.toThrow();
  });
});

describe('normalizeTimeInput（LLM 入参收敛）', () => {
  it('同时给起止日期 → 自定义区间', () => {
    expect(normalizeTimeInput({ startDate: '2026-06-01', endDate: '2026-06-30' })).toEqual({
      startDate: '2026-06-01',
      endDate: '2026-06-30',
    });
  });

  it('只给 preset → 预设', () => {
    expect(normalizeTimeInput({ preset: '30d' })).toEqual({ preset: '30d' });
  });

  it('都不给 → 默认 7d', () => {
    expect(normalizeTimeInput({})).toEqual({ preset: '7d' });
  });

  it('只给一个日期 → 报错让模型自纠（不静默兜底）', () => {
    expect(() => normalizeTimeInput({ startDate: '2026-06-01' })).toThrow(/同时提供/);
    expect(() => normalizeTimeInput({ endDate: '2026-06-30' })).toThrow(/同时提供/);
  });

  it('非法日期 → 报错', () => {
    expect(() => normalizeTimeInput({ startDate: '2026-02-30', endDate: '2026-03-01' })).toThrow(
      /YYYY-MM-DD/,
    );
  });

  it('自定义区间优先于 preset（模型多填不误判）', () => {
    expect(
      normalizeTimeInput({ preset: '7d', startDate: '2026-06-01', endDate: '2026-06-30' }),
    ).toEqual({ startDate: '2026-06-01', endDate: '2026-06-30' });
  });

  it('空白字符串视为未提供', () => {
    expect(normalizeTimeInput({ startDate: '  ', endDate: '  ', preset: 'today' })).toEqual({
      preset: 'today',
    });
  });
});
