import { describe, expect, it } from 'vitest';
import { SETTING_GROUPS, type SettingFieldView } from '@meiliclub/shared';
import { SETTINGS_TAB_ITEMS, TAB_DOMAINS } from './constants';
import {
  applyPaymentFieldCopy,
  PAYMENT_GROUP_SECTIONS,
  requiredPaymentFieldKeys,
  resolveBrandSharing,
  resolvePaymentMode,
  validatePaymentSave,
  visiblePaymentSections,
  type PaymentGroupKey,
} from './payment-sections';
import type { Edits, GroupState } from './types';

const makeField = (key: string, overrides: Partial<SettingFieldView> = {}): SettingFieldView => ({
  key,
  label: key,
  type: 'text',
  isSecret: false,
  derivedOnly: false,
  isSet: false,
  source: 'none',
  ...overrides,
});

const makeWepayGroup = (fields: SettingFieldView[] = []): GroupState => ({
  key: 'wepay',
  label: '微信支付',
  description: '',
  domain: 'payment',
  kind: 'system',
  fields: [
    makeField('WX_PAY_MODE', {
      label: '支付接入模式',
      type: 'text',
      defaultValue: 'direct',
      value: 'direct',
      isSet: true,
      source: 'db',
    }),
    makeField('WX_PAY_BRAND_SHARING_ENABLED', {
      label: '连锁品牌分账（品牌分账）',
      type: 'boolean',
      defaultValue: 'false',
    }),
    ...fields,
  ],
});

/**
 * 支付设置分段守卫：sections 只是渲染分段（保存按整组提交），
 * 漏写一个字段就会在页面上不可编辑——这里对照 shared catalog 逐组校验。
 */
describe('支付设置分段覆盖 SETTING_GROUPS', () => {
  const groupFields = (key: string) =>
    SETTING_GROUPS.find((g) => g.key === key)?.fields.map((f) => f.key) ?? [];

  for (const groupKey of ['wepay', 'wepay_sp', 'profit_sharing'] as const) {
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

describe('支付设置按 WX_PAY_MODE 与品牌分账开关裁剪分段', () => {
  const visibleKeys = (
    groupKey: PaymentGroupKey,
    mode: 'direct' | 'partner',
    brandSharing = false,
  ) => visiblePaymentSections(groupKey, mode, brandSharing).flatMap((s) => s.fieldKeys);

  it('direct：wepay 只显示公共分区 + 直连参数，不显示服务商参数/分账开关/品牌字段', () => {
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
    expect(keys).not.toContain('WX_PAY_BRAND_SHARING_ENABLED');
    // 分账手续费为公共分区：直连模式同样可见
    expect(keys).toContain('PROFIT_SHARING_FEE_BPS');
    expect(visibleKeys('wepay_sp', 'direct')).toEqual([]);
    expect(visibleKeys('profit_sharing', 'direct')).toEqual([]);
  });

  it('partner 普通服务商分账（默认 false）：显示分账开关，不显示品牌全称字段，并带普通分账提示', () => {
    const keys = visibleKeys('wepay', 'partner', false);
    expect(keys).toEqual(
      expect.arrayContaining([
        'WX_PAY_MODE',
        'WX_PAY_APP_ID',
        'WX_PAY_SUB_MCH_ID',
        'WX_PAY_SUB_APP_ID',
        'WX_PAY_BRAND_SHARING_ENABLED',
        'PROFIT_SHARING_FEE_BPS',
        'WX_PAY_NOTIFY_URL',
        'WX_PAY_SANDBOX',
      ]),
    );
    expect(keys).not.toContain('WX_PAY_COLLECT_MODE');
    expect(keys).not.toContain('WX_PAY_MCH_ID');
    expect(keys).not.toContain('WX_PAY_PRIVATE_KEY_PEM');

    const feeSection = visiblePaymentSections('wepay', 'partner', false).find((s) =>
      s.fieldKeys.includes('PROFIT_SHARING_FEE_BPS'),
    )!;
    expect(feeSection.title).toContain('分账手续费');
    expect(
      PAYMENT_GROUP_SECTIONS.wepay.find((s) => s.fieldKeys.includes('PROFIT_SHARING_FEE_BPS'))!
        .scope,
    ).toBe('common');

    const spKeys = visibleKeys('wepay_sp', 'partner', false);
    expect(spKeys).toEqual(
      expect.arrayContaining([
        'WX_PAY_SP_MCH_ID',
        'MERCHANT_SETTLEMENT_ID',
        'WX_PAY_SP_NOTIFY_URL',
      ]),
    );
    expect(spKeys).not.toContain('WX_PAY_SP_BRAND_MCH_NAME');

    const sections = visiblePaymentSections('wepay', 'partner', false);
    const modeSection = sections.find((s) => s.fieldKeys.includes('WX_PAY_BRAND_SHARING_ENABLED'))!;
    expect(modeSection.notice).toContain('普通服务商分账');
    expect(modeSection.notice).toContain('分账授权');
  });

  it('partner 连锁品牌分账（true）：显示 WX_PAY_SP_BRAND_MCH_NAME（必填）与品牌提示', () => {
    const spKeys = visibleKeys('wepay_sp', 'partner', true);
    expect(spKeys).toContain('WX_PAY_SP_BRAND_MCH_NAME');

    const spSections = visiblePaymentSections('wepay_sp', 'partner', true);
    const brandSection = spSections.find((s) => s.fieldKeys.includes('WX_PAY_SP_BRAND_MCH_NAME'))!;
    expect(brandSection.requiredKeys).toEqual(['WX_PAY_SP_BRAND_MCH_NAME']);
    expect(brandSection.notice).toContain('brand_mchid');

    const modeSection = visiblePaymentSections('wepay', 'partner', true).find((s) =>
      s.fieldKeys.includes('WX_PAY_BRAND_SHARING_ENABLED'),
    )!;
    expect(modeSection.notice).toContain('连锁品牌分账');
    expect(modeSection.notice).toContain('brand_mchid');
    expect(modeSection.notice).toContain('50%');
  });

  it('profit_sharing 仅 partner 显示，含分账引擎参数与折叠高级参数', () => {
    const sections = visiblePaymentSections('profit_sharing', 'partner', false);
    const keys = sections.flatMap((s) => s.fieldKeys);
    expect(keys).toEqual(
      expect.arrayContaining([
        'PROFIT_SHARING_ENABLED',
        'PROFIT_SHARING_CAP_BPS',
        'PROFIT_SHARING_AFTERSALE_DAYS',
        'PROFIT_SHARING_MAX_RETRY',
      ]),
    );
    expect(sections.filter((s) => s.collapsed).flatMap((s) => s.fieldKeys)).toContain(
      'PROFIT_SHARING_AFTERSALE_DAYS',
    );
    const capSection = sections.find((s) => s.fieldKeys.includes('PROFIT_SHARING_CAP_BPS'))!;
    expect(capSection.notice).toContain('普通服务商分账');
    const brandCap = visiblePaymentSections('profit_sharing', 'partner', true).find((s) =>
      s.fieldKeys.includes('PROFIT_SHARING_CAP_BPS'),
    )!;
    expect(brandCap.notice).toContain('50%');
  });

  it('resolvePaymentMode 优先表单当前编辑值，其次已存值，最后默认 direct', () => {
    const group = makeWepayGroup();
    expect(resolvePaymentMode([group], { WX_PAY_MODE: 'partner' })).toBe('partner');
    expect(resolvePaymentMode([group], {})).toBe('direct');
    const savedPartner = {
      ...group,
      fields: group.fields.map((f) => (f.key === 'WX_PAY_MODE' ? { ...f, value: 'partner' } : f)),
    };
    expect(resolvePaymentMode([savedPartner], {})).toBe('partner');
    expect(resolvePaymentMode([savedPartner], { WX_PAY_MODE: 'direct' })).toBe('direct');
  });

  it('resolveBrandSharing 优先表单当前编辑值，其次已存值，最后默认 false', () => {
    const group = makeWepayGroup();
    expect(resolveBrandSharing([group], {})).toBe(false);
    expect(resolveBrandSharing([group], { WX_PAY_BRAND_SHARING_ENABLED: 'true' })).toBe(true);
    const savedTrue = {
      ...group,
      fields: group.fields.map((f) =>
        f.key === 'WX_PAY_BRAND_SHARING_ENABLED'
          ? { ...f, value: 'true', isSet: true, source: 'db' as const }
          : f,
      ),
    };
    expect(resolveBrandSharing([savedTrue], {})).toBe(true);
    expect(resolveBrandSharing([savedTrue], { WX_PAY_BRAND_SHARING_ENABLED: 'false' })).toBe(false);
  });
});

describe('支付字段文案与保存校验', () => {
  const subMchField = makeField('WX_PAY_SUB_MCH_ID', {
    label: '特约商户号（partner 必填）',
    help: '静态帮助',
  });
  const brandNameField = makeField('WX_PAY_SP_BRAND_MCH_NAME', {
    label: '品牌（服务商）商户全称',
  });

  it('applyPaymentFieldCopy 按开关切换 WX_PAY_SUB_MCH_ID 的 label/help 口径', () => {
    const group: GroupState = {
      ...makeWepayGroup(),
      fields: [...makeWepayGroup().fields, subMchField],
    };
    const standard = applyPaymentFieldCopy(group, false).fields.find(
      (f) => f.key === 'WX_PAY_SUB_MCH_ID',
    )!;
    expect(standard.label).toContain('收款子商户号');
    expect(standard.help).toContain('收款子商户号');
    expect(standard.help).not.toContain('品牌主商户号');

    const brand = applyPaymentFieldCopy(group, true).fields.find(
      (f) => f.key === 'WX_PAY_SUB_MCH_ID',
    )!;
    expect(brand.label).toContain('品牌主商户号');
    expect(brand.help).toContain('brand_mchid');
    expect(brand.help).not.toContain('普通服务商分账模式下为收款子商户号');
  });

  it('applyPaymentFieldCopy 开启品牌分账时品牌全称 label 标注必填；关闭时保持原样', () => {
    const group: GroupState = {
      ...makeWepayGroup(),
      fields: [...makeWepayGroup().fields, brandNameField],
    };
    expect(
      applyPaymentFieldCopy(group, true).fields.find((f) => f.key === 'WX_PAY_SP_BRAND_MCH_NAME')!
        .label,
    ).toContain('必填');
    expect(
      applyPaymentFieldCopy(group, false).fields.find((f) => f.key === 'WX_PAY_SP_BRAND_MCH_NAME')!
        .label,
    ).toBe('品牌（服务商）商户全称');
  });

  it('validatePaymentSave：partner + 品牌分账开启缺必填项拦截（跨组字段以已存值为准）', () => {
    const storedBrandName = {
      ...brandNameField,
      value: '品牌子公司有限公司',
      isSet: true,
      source: 'db' as const,
    };
    const groups = [
      makeWepayGroup([subMchField]),
      { ...makeWepayGroup(), key: 'wepay_sp', fields: [storedBrandName] },
      { ...makeWepayGroup(), key: 'profit_sharing', fields: [] },
    ];
    const edits: Edits = { WX_PAY_MODE: 'partner', WX_PAY_BRAND_SHARING_ENABLED: 'true' };
    const err = validatePaymentSave('wepay', groups, edits);
    expect(err).toContain('WX_PAY_SUB_MCH_ID');
    expect(err).not.toContain('WX_PAY_SP_BRAND_MCH_NAME');

    // 未保存的跨组编辑不算：品牌全称 field 未存值时仍拦截
    const unsavedGroups = [
      makeWepayGroup([subMchField]),
      { ...makeWepayGroup(), key: 'wepay_sp', fields: [brandNameField] },
      { ...makeWepayGroup(), key: 'profit_sharing', fields: [] },
    ];
    const unsavedErr = validatePaymentSave('wepay', unsavedGroups, {
      ...edits,
      WX_PAY_SUB_MCH_ID: '1900000100',
      WX_PAY_SP_BRAND_MCH_NAME: '品牌子公司有限公司',
    });
    expect(unsavedErr).toContain('WX_PAY_SP_BRAND_MCH_NAME');

    // 本组字段 WX_PAY_SUB_MCH_ID 用本次编辑值即可通过
    expect(
      validatePaymentSave('wepay', groups, {
        ...edits,
        WX_PAY_SUB_MCH_ID: '1900000100',
      }),
    ).toBeNull();
  });

  it('validatePaymentSave：普通服务商分账不需要品牌全称；PROFIT_SHARING_ENABLED=true 仅 partner', () => {
    const groups = [
      makeWepayGroup([subMchField]),
      { ...makeWepayGroup(), key: 'wepay_sp', fields: [brandNameField] },
      {
        ...makeWepayGroup(),
        key: 'profit_sharing',
        fields: [
          makeField('PROFIT_SHARING_ENABLED', {
            type: 'boolean',
            defaultValue: 'false',
          }),
        ],
      },
    ];
    expect(
      validatePaymentSave('wepay', groups, {
        WX_PAY_MODE: 'partner',
        WX_PAY_BRAND_SHARING_ENABLED: 'false',
        WX_PAY_SUB_MCH_ID: '1900000108',
      }),
    ).toBeNull();

    expect(
      validatePaymentSave('profit_sharing', groups, {
        WX_PAY_MODE: 'direct',
        PROFIT_SHARING_ENABLED: 'true',
      }),
    ).toContain('仅支持 WX_PAY_MODE=partner');

    // 已存 partner 后允许开启分账引擎
    const partnerGroups = [
      {
        ...makeWepayGroup(),
        fields: makeWepayGroup().fields.map((f) =>
          f.key === 'WX_PAY_MODE'
            ? { ...f, value: 'partner', isSet: true, source: 'db' as const }
            : f,
        ),
      },
      groups[1],
      groups[2],
    ];
    expect(
      validatePaymentSave('profit_sharing', partnerGroups, { PROFIT_SHARING_ENABLED: 'true' }),
    ).toBeNull();

    // 无关分组不校验
    expect(validatePaymentSave('base', groups, { PROFIT_SHARING_ENABLED: 'true' })).toBeNull();
  });

  it('requiredPaymentFieldKeys 随模式/开关变化', () => {
    expect(requiredPaymentFieldKeys('direct', false)).not.toContain('WX_PAY_SP_BRAND_MCH_NAME');
    expect(requiredPaymentFieldKeys('direct', false)).not.toContain('WX_PAY_SUB_MCH_ID');
    expect(requiredPaymentFieldKeys('partner', false)).toContain('WX_PAY_SUB_MCH_ID');
    expect(requiredPaymentFieldKeys('partner', false)).not.toContain('WX_PAY_SP_BRAND_MCH_NAME');
    expect(requiredPaymentFieldKeys('partner', true)).toContain('WX_PAY_SP_BRAND_MCH_NAME');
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

  it('wepay / wepay_sp / profit_sharing 属 payment 域，小程序/企微/侧边栏仍在 channel 域', () => {
    const domainOf = (key: string) => SETTING_GROUPS.find((g) => g.key === key)?.domain;
    expect(domainOf('wepay')).toBe('payment');
    expect(domainOf('wepay_sp')).toBe('payment');
    expect(domainOf('profit_sharing')).toBe('payment');
    expect(domainOf('miniapp')).toBe('channel');
    expect(domainOf('wecom')).toBe('channel');
    expect(domainOf('sidebar')).toBe('channel');
  });
});
