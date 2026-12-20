import { describe, expect, it } from 'vitest';
import { SETTING_GROUPS } from '@meiliclub/shared';
import { SETTINGS_TAB_ITEMS, TAB_DOMAINS } from './constants';
import { PAYMENT_GROUP_SECTIONS } from './payment-sections';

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

describe('支付设置 Tab 与配置域映射', () => {
  it('存在独立的「支付设置」Tab，且只映射 payment 域', () => {
    const tab = SETTINGS_TAB_ITEMS.find((t) => t.key === 'payment');
    expect(tab).toBeDefined();
    expect(tab?.label).toBe('支付设置');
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
