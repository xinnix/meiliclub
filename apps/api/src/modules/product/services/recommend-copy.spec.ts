import { describe, expect, it } from 'vitest';
import { buildReason, daySince } from './recommend-copy';

describe('buildReason', () => {
  it('REPURCHASE:真实月份入文案', () => {
    const r = buildReason('REPURCHASE', { confirmedAt: new Date('2026-10-05T10:00:00+08:00') });
    expect(r.type).toBe('REPURCHASE');
    expect(r.text).toBe('你 10 月买过它,现在补正合适');
  });

  it('REPURCHASE:confirmedAt 缺失走兜底,无 undefined', () => {
    const r = buildReason('REPURCHASE', {});
    expect(r.text).toBe('你买过它,现在补正合适');
    expect(r.text).not.toContain('undefined');
  });

  it('PREFERENCE:偏好词入文案', () => {
    const r = buildReason('PREFERENCE', { favorite: '补水保湿' });
    expect(r.text).toBe('按你偏好的「补水保湿」挑的');
  });

  it('PREFERENCE:超长偏好词截断', () => {
    const r = buildReason('PREFERENCE', { favorite: '一'.repeat(50) });
    expect(r.text.length).toBeLessThanOrEqual(41); // 仓库约定:slice(0,max)+… 总长 max+1(greeting clampName 同款)
    expect(r.text.endsWith('…')).toBe(true);
  });

  it('PREFERENCE:favorite 缺失走兜底', () => {
    expect(buildReason('PREFERENCE', {}).text).toBe('按你填的偏好挑的');
  });

  it('VIEWED/NEW/FEATURED:固定文案', () => {
    expect(buildReason('VIEWED', {}).text).toBe('你最近看过它');
    expect(buildReason('NEW', {}).text).toBe('新上架,给你留意着');
    expect(buildReason('FEATURED', {}).text).toBe('本期主推');
  });

  it('HOT:真实件数入文案,缺失走兜底', () => {
    expect(buildReason('HOT', { soldCount: 12 }).text).toBe('本月热销,已售 12 件');
    expect(buildReason('HOT', {}).text).toBe('本月热销款');
    expect(buildReason('HOT', { soldCount: 0 }).text).toBe('本月热销款');
  });

  it('全部模板输出不含 undefined/null 字样', () => {
    const types = ['REPURCHASE', 'PREFERENCE', 'VIEWED', 'HOT', 'NEW', 'FEATURED'] as const;
    for (const t of types) {
      const text = buildReason(t, {}).text;
      expect(text).not.toContain('undefined');
      expect(text).not.toContain('null');
      expect(text.length).toBeGreaterThan(0);
    }
  });
});

describe('daySince', () => {
  it('与 greeting.ts 同口径:当天=第 1 天', () => {
    const now = new Date('2026-11-12T12:00:00+08:00');
    expect(daySince(new Date('2026-11-12T08:00:00+08:00'), now)).toBe(1);
  });

  it('跨一天为第 2 天', () => {
    const now = new Date('2026-11-13T12:00:00+08:00');
    expect(daySince(new Date('2026-11-12T08:00:00+08:00'), now)).toBe(2);
  });
});
