import { describe, expect, it } from 'vitest';
import {
  isWechatPlaceholderUsername,
  resolveCustomerDisplayName,
  resolveCustomerDisplayPhone,
  resolveSecondaryUsername,
  wechatCustomerFallbackName,
} from './customer-display';

describe('customer-display（管理端顾客展示回退口径）', () => {
  it('展示名回退链：contactNickname → user.nickname → username → userId', () => {
    expect(
      resolveCustomerDisplayName({
        userId: 'u_1',
        contactNickname: '企微小美',
        nickname: 'User 昵称',
        username: 'alice',
      }),
    ).toBe('企微小美');
    expect(
      resolveCustomerDisplayName({
        userId: 'u_1',
        contactNickname: null,
        nickname: 'User 昵称',
        username: 'alice',
      }),
    ).toBe('User 昵称');
    expect(
      resolveCustomerDisplayName({
        userId: 'u_1',
        contactNickname: '  ',
        nickname: null,
        username: 'alice',
      }),
    ).toBe('alice');
    expect(
      resolveCustomerDisplayName({
        userId: 'u_1',
        contactNickname: null,
        nickname: null,
        username: null,
      }),
    ).toBe('u_1');
    expect(resolveCustomerDisplayName({})).toBe('-');
  });

  it('wx_ 占位 username 不直接露出，改为「微信顾客 · userId 末 6 位」', () => {
    expect(
      resolveCustomerDisplayName({
        userId: 'user_abcdef123456',
        nickname: null,
        username: 'wx_oIyFf7abcdef',
      }),
    ).toBe('微信顾客 · 123456');
    expect(wechatCustomerFallbackName('user_abcdef123456')).toBe('微信顾客 · 123456');
    expect(wechatCustomerFallbackName(null)).toBe('微信顾客');
    expect(isWechatPlaceholderUsername('wx_oIyFf7abcdef')).toBe(true);
    expect(isWechatPlaceholderUsername('alice')).toBe(false);
  });

  it('手机号回退：user.phone → contactPhone → -', () => {
    expect(resolveCustomerDisplayPhone({ phone: '13811111111', contactPhone: '13999999999' })).toBe(
      '13811111111',
    );
    expect(resolveCustomerDisplayPhone({ phone: null, contactPhone: '13999999999' })).toBe(
      '13999999999',
    );
    expect(resolveCustomerDisplayPhone({ phone: '  ', contactPhone: null })).toBe('-');
    expect(resolveCustomerDisplayPhone({})).toBe('-');
  });

  it('副行 username：与主名重复或 wx_ 占位时不展示', () => {
    expect(
      resolveSecondaryUsername({
        userId: 'u_1',
        contactNickname: '企微小美',
        nickname: 'User 昵称',
        username: 'alice',
      }),
    ).toBe('alice');
    expect(
      resolveSecondaryUsername({
        userId: 'u_1',
        nickname: null,
        username: 'wx_oIyFf7abcdef',
      }),
    ).toBeNull();
    expect(
      resolveSecondaryUsername({
        userId: 'u_1',
        nickname: null,
        username: 'alice',
      }),
    ).toBeNull();
  });
});
