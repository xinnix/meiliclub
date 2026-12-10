import { describe, expect, it } from 'vitest';
import { FAIL_REASON_TEXT, MAX_BATCH_USERS, parseUserIds } from './couponGrantLogic';

/** 定向发券预检的纯逻辑守卫：userId 清单解析 + 契约映射 */
describe('定向发券 userId 清单解析', () => {
  it('换行/逗号/空格/顿号混排分隔，去空并保序去重', () => {
    expect(parseUserIds('u1\nu2，u3 u1, u2 、u4')).toEqual(['u1', 'u2', 'u3', 'u4']);
  });

  it('空白输入返回空数组', () => {
    expect(parseUserIds('  \n，、 ')).toEqual([]);
  });

  it('单值去首尾空白后原样保留', () => {
    expect(parseUserIds('  user_abc  ')).toEqual(['user_abc']);
  });
});

describe('定向发券契约映射', () => {
  it('失败原因中文映射齐全', () => {
    expect(FAIL_REASON_TEXT.USER_NOT_FOUND).toBe('用户不存在');
    expect(FAIL_REASON_TEXT.TEMPLATE_LIMIT).toBe('模板发放上限不足');
  });

  it('单次发放上限与契约一致', () => {
    expect(MAX_BATCH_USERS).toBe(500);
  });
});
