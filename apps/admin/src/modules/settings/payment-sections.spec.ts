import { describe, expect, it } from 'vitest';
import { SETTING_GROUPS } from '@meiliclub/shared';
import { SETTINGS_TAB_ITEMS, TAB_DOMAINS } from './constants';
import {
  PAYMENT_GROUP_SECTIONS,
  resolvePaymentMode,
  visiblePaymentSections,
} from './payment-sections';

/**
 * 支付设置分段守卫：sections 只是渲染分段（保存按整组提交），
 * 漏写一个字段就会在页面上不可编辑——这里对照 shared catalog 逐组校验。
 */
describe('支付设置分段覆盖 SETTING_GROUPS', () => {
  const groupFields = (key: string) =>
    SETTING_GROUPS.find((g) => g.key === key)?.fields.map((f) => f.key) ?? [];

  for (const groupKey of ['wepay', 'wepay_sp'] as const) {
    it(`${groupKey} 每个字段恰好出现在一个 section（不漏、不重、无多余）`, () => {
      const sections = PAYMENT_GROUP_SECTIONS[groupKey];
      const sectionedKeys = sections.flatMap((s) => s.fieldKeys);
      const catalogKeys = groupFields(groupKey);

      expect(catalogKeys.length).toBeGreaterThan(0);
      expect(new Set(sectionedKeys).size, '同一字段被重复分段').toBe(sectionedKeys.length);
      expect([...sectionedKeys].sort()).toEqual([...catalogKeys].sort());
    });

    it(`${groupKey} 的每个 section 都非空且有标题`, () => {
      for (const section of PAYMENT_GROUP_SECTIONS[groupKey]) {
        expect(section.title.trim().length).toBeGreaterThan(0);
        expect(section.fieldKeys.length).toBeGreaterThan(0);
      }
    });
  }
});

describe('支付设置按 WX_PAY_MODE 裁剪分段', () => {
  const visibleKeys = (groupKey: 'wepay' | 'wepay_sp', mode: 'direct' | 'partner') =>
    visiblePaymentSections(groupKey, mode).flatMap((s) => s.fieldKeys);

  it('direct：wepay 只显示公共模式设置 + 直连参数，不显示服务商参数', () => {
    const keys = visibleKeys('wepay', 'direct');
    expect(keys).toEqual(
      expect.arrayContaining([
        'WX_PAY_MODE',
        'WX_PAY_APP_ID',
        'WX_PAY_MCH_ID',
        'WX_PAY_PRIVATE_KEY_PEM',
        'WX_PAY_NOTIFY_URL',
        'WX_PAY_SANDBOX',
      ]),
    );
    expect(keys).not.toContain('WX_PAY_COLLECT_MODE');
    expect(keys).not.toContain('WX_PAY_SUB_MCH_ID');
    expect(keys).not.toContain('WX_PAY_SUB_APP_ID');
  });

  it('partner：wepay 只显示公共模式设置 + 服务商参数，不显示直连参数；已退役的 WX_PAY_COLLECT_MODE 不在列', () => {
    const keys = visibleKeys('wepay', 'partner');
    expect(keys).toEqual(
      expect.arrayContaining([
        'WX_PAY_MODE',
        'WX_PAY_APP_ID',
        'WX_PAY_SUB_MCH_ID',
        'WX_PAY_SUB_APP_ID',
        'WX_PAY_NOTIFY_URL',
        'WX_PAY_SANDBOX',
      ]),
    );
    expect(keys).not.toContain('WX_PAY_COLLECT_MODE');
    expect(keys).not.toContain('WX_PAY_MCH_ID');
    expect(keys).not.toContain('WX_PAY_PRIVATE_KEY_PEM');
  });

  it('wepay_sp 全部归属服务商参数块', () => {
    expect(visibleKeys('wepay_sp', 'direct')).toEqual([]);
    expect(visibleKeys('wepay_sp', 'partner')).toEqual(
      expect.arrayContaining([
        'WX_PAY_SP_MCH_ID',
        'MERCHANT_SETTLEMENT_ID',
        'WX_PAY_SP_NOTIFY_URL',
      ]),
    );
  });

  it('resolvePaymentMode 优先表单当前编辑值，其次已存值，最后默认 direct', () => {
    const group = {
      key: 'wepay',
      label: '微信支付',
      description: '',
      domain: 'payment' as const,
      kind: 'system' as const,
      fields: [
        {
          key: 'WX_PAY_MODE',
          label: '支付接入模式',
          type: 'text' as const,
          isSecret: false,
          derivedOnly: false,
          isSet: true,
          source: 'db' as const,
          value: 'direct',
          defaultValue: 'direct',
        },
      ],
    };
    expect(resolvePaymentMode([group], { WX_PAY_MODE: 'partner' })).toBe('partner');
    expect(resolvePaymentMode([group], {})).toBe('direct');
    const savedPartner = { ...group, fields: [{ ...group.fields[0], value: 'partner' }] };
    expect(resolvePaymentMode([savedPartner], {})).toBe('partner');
    expect(resolvePaymentMode([savedPartner], { WX_PAY_MODE: 'direct' })).toBe('direct');
  });
});

describe('支付与分账参数 Tab 与配置域映射', () => {
  it('存在独立的「支付与分账参数」Tab，且只映射 payment 域', () => {
    const tab = SETTINGS_TAB_ITEMS.find((t) => t.key === 'payment');
    expect(tab).toBeDefined();
    expect(tab?.label).toBe('支付与分账参数');
    expect(tab?.domains).toEqual(['payment']);
    expect(TAB_DOMAINS.payment).toEqual(['payment']);
  });

  it('wepay / wepay_sp 属 payment 域，小程序/企微/侧边栏仍在 channel 域', () => {
    const domainOf = (key: string) => SETTING_GROUPS.find((g) => g.key === key)?.domain;
    expect(domainOf('wepay')).toBe('payment');
    expect(domainOf('wepay_sp')).toBe('payment');
    expect(domainOf('miniapp')).toBe('channel');
    expect(domainOf('wecom')).toBe('channel');
    expect(domainOf('sidebar')).toBe('channel');
  });
});
