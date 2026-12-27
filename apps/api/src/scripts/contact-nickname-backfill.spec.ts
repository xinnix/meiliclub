import { describe, expect, it } from 'vitest';
import {
  classifyWecomError,
  computeCoverage,
  isEmptyField,
  isDryRun,
  parseDelayMs,
  planProfileUpdate,
} from './contact-nickname-backfill';

describe('contact-nickname-backfill 纯逻辑', () => {
  it('导入模块不应触发顶层执行副作用（可被 require）', () => {
    expect(classifyWecomError).toBeTypeOf('function');
  });

  describe('classifyWecomError', () => {
    it('access_token 失效/过期与权限错误应中止', () => {
      expect(classifyWecomError(40014)).toBe('abort');
      expect(classifyWecomError(42001)).toBe('abort');
      expect(classifyWecomError(48002)).toBe('abort');
    });

    it('非好友/无效 external_userid 应跳过', () => {
      expect(classifyWecomError(84061)).toBe('skip');
      expect(classifyWecomError(40096)).toBe('skip');
      expect(classifyWecomError(40003)).toBe('skip');
    });

    it('其他错误或缺失 errcode 记为失败', () => {
      expect(classifyWecomError(49004)).toBe('fail');
      expect(classifyWecomError(undefined)).toBe('fail');
      expect(classifyWecomError(0)).toBe('fail');
    });
  });

  describe('isEmptyField', () => {
    it('null / undefined / 空串 / 空白串视为空', () => {
      expect(isEmptyField(null)).toBe(true);
      expect(isEmptyField(undefined)).toBe(true);
      expect(isEmptyField('')).toBe(true);
      expect(isEmptyField('   ')).toBe(true);
    });

    it('非空串不视为空', () => {
      expect(isEmptyField('小美')).toBe(false);
    });
  });

  describe('planProfileUpdate', () => {
    it('昵称与头像均为空时按企微返回值补齐', () => {
      expect(
        planProfileUpdate(
          { nickname: null, avatarUrl: '' },
          { name: ' 小美 ', avatarUrl: 'https://cdn/a.png' },
        ),
      ).toEqual({ nickname: '小美', avatarUrl: 'https://cdn/a.png' });
    });

    it('已有值不覆盖（仅空写）', () => {
      expect(
        planProfileUpdate(
          { nickname: '旧昵称', avatarUrl: 'https://old' },
          { name: '新昵称', avatarUrl: 'https://new' },
        ),
      ).toBeNull();
    });

    it('部分为空只更新空缺字段', () => {
      expect(
        planProfileUpdate(
          { nickname: '已有', avatarUrl: null },
          { name: '新', avatarUrl: 'https://a' },
        ),
      ).toEqual({ avatarUrl: 'https://a' });
      expect(
        planProfileUpdate(
          { nickname: '', avatarUrl: 'https://old' },
          { name: '新', avatarUrl: 'https://a' },
        ),
      ).toEqual({ nickname: '新' });
    });

    it('企微侧也无值时不产生更新', () => {
      expect(
        planProfileUpdate({ nickname: null, avatarUrl: null }, { name: '  ', avatarUrl: null }),
      ).toBeNull();
    });
  });

  describe('computeCoverage', () => {
    it('计算覆盖率并保留一位小数', () => {
      expect(computeCoverage(200, 50)).toEqual({ total: 200, withNickname: 50, rate: '25.0' });
      expect(computeCoverage(3, 1)).toEqual({ total: 3, withNickname: 1, rate: '33.3' });
    });

    it('总数为 0 时覆盖率为 0.0', () => {
      expect(computeCoverage(0, 0)).toEqual({ total: 0, withNickname: 0, rate: '0.0' });
    });
  });

  describe('parseDelayMs', () => {
    it('默认 100ms，合法值覆盖，非法值回退', () => {
      expect(parseDelayMs(undefined)).toBe(100);
      expect(parseDelayMs('')).toBe(100);
      expect(parseDelayMs('0')).toBe(0);
      expect(parseDelayMs('250')).toBe(250);
      expect(parseDelayMs('abc')).toBe(100);
      expect(parseDelayMs('-1')).toBe(100);
    });
  });

  describe('isDryRun', () => {
    it('仅 1/true 为演练模式', () => {
      expect(isDryRun('1')).toBe(true);
      expect(isDryRun('true')).toBe(true);
      expect(isDryRun('0')).toBe(false);
      expect(isDryRun(undefined)).toBe(false);
    });
  });
});
