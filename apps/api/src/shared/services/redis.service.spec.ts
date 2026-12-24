import { describe, expect, it } from 'vitest';
import { resolveRedisDb } from './redis.service';

describe('resolveRedisDb（REDIS_DB 读取）', () => {
  it('合法非负整数按数值使用', () => {
    expect(resolveRedisDb('10')).toBe(10);
    expect(resolveRedisDb('0')).toBe(0);
    expect(resolveRedisDb(5)).toBe(5);
  });

  it('缺省/空串/非法值回落 0', () => {
    expect(resolveRedisDb(undefined)).toBe(0);
    expect(resolveRedisDb('')).toBe(0);
    expect(resolveRedisDb('abc')).toBe(0);
    expect(resolveRedisDb('-1')).toBe(0);
    expect(resolveRedisDb('1.5')).toBe(0);
  });
});
