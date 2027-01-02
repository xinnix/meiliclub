import { describe, expect, it } from 'vitest';
import { SETTING_GROUPS } from './settings-catalog';

describe('settings-catalog 企微组织同步根配置', () => {
  it('WX_WORK_STAFF_DEPARTMENT_ID 为品牌总部部门 ID 口径（key 不变）', () => {
    const wecom = SETTING_GROUPS.find((g) => g.key === 'wecom');
    const field = wecom?.fields.find((f) => f.key === 'WX_WORK_STAFF_DEPARTMENT_ID');
    expect(field).toBeDefined();
    expect(field!.label).toBe('品牌总部部门 ID');
    expect(field!.help).toContain('根部门');
    expect(field!.help).toContain('全部下级子部门');
    expect(field!.help).toContain('可见范围');
    expect(`${wecom!.label}${wecom!.description}`).not.toContain('销售部门');
  });
});

describe('settings-catalog 企微组织同步应急开关', () => {
  it('WECOM_ORG_SYNC_ENABLED 登记于 wecom 组：boolean、默认 false、可选', () => {
    const wecom = SETTING_GROUPS.find((g) => g.key === 'wecom')!;
    const field = wecom.fields.find((f) => f.key === 'WECOM_ORG_SYNC_ENABLED')!;
    expect(field).toBeDefined();
    expect(field.type).toBe('boolean');
    expect(field.defaultValue).toBe('false');
    expect(field.optional).toBe(true);
  });
});

describe('settings-catalog 体检与提示元数据（Batch 0 排雷）', () => {
  const groupOf = (key: string) => SETTING_GROUPS.find((g) => g.key === key)!;
  const fieldOf = (groupKey: string, fieldKey: string) =>
    groupOf(groupKey).fields.find((f) => f.key === fieldKey)!;

  it('有 defaultValue 的字段一律 optional（避免体检误报缺失）', () => {
    const offenders = SETTING_GROUPS.flatMap((g) =>
      g.fields
        .filter((f) => f.defaultValue !== undefined && !f.optional)
        .map((f) => `${g.key}.${f.key}`),
    );
    expect(offenders).toEqual([]);
  });

  it('wepay 私钥/公钥兼容路径与 KF 默认客服账号为可选', () => {
    expect(fieldOf('wepay', 'WX_PAY_PRIVATE_KEY_PATH').optional).toBe(true);
    expect(fieldOf('wepay', 'WX_PAY_PUBLIC_KEY_PATH').optional).toBe(true);
    expect(fieldOf('kf_access', 'WX_WORK_KF_OPEN_KFID').optional).toBe(true);
  });

  it('NOTIFY_PROFIT_SHARING_ENABLED 登记进 notify 组（默认开启、可选）', () => {
    const field = fieldOf('notify', 'NOTIFY_PROFIT_SHARING_ENABLED');
    expect(field).toBeDefined();
    expect(field.type).toBe('boolean');
    expect(field.defaultValue).toBe('true');
    expect(field.optional).toBe(true);
    expect(groupOf('notify').fields.some((f) => f.key === 'NOTIFY_PROFIT_SHARING_ENABLED')).toBe(
      true,
    );
  });

  it('NOTIFY_BEAUTICIAN_SWITCH_SKIPPED_ENABLED 登记进 notify 组（默认开启、可选）', () => {
    const field = fieldOf('notify', 'NOTIFY_BEAUTICIAN_SWITCH_SKIPPED_ENABLED');
    expect(field).toBeDefined();
    expect(field.type).toBe('boolean');
    expect(field.defaultValue).toBe('true');
    expect(field.optional).toBe(true);
    expect(field.help).toContain('channel.beautician_switch_skipped');
  });

  it('AIBOT_* 需重启项仅标记长连接三字段，日报推送目标不标记', () => {
    const aibot = groupOf('aibot').fields;
    const restartKeys = aibot.filter((f) => f.requiresRestart).map((f) => f.key);
    expect(restartKeys.sort()).toEqual(
      ['AIBOT_ENABLED', 'WX_WORK_AIBOT_ID', 'WX_WORK_AIBOT_SECRET'].sort(),
    );
    expect(fieldOf('aibot', 'AIBOT_DAILY_REPORT_CHATID').requiresRestart).toBeUndefined();
  });
});

describe('settings-catalog 手动分账批次：PROFIT_SHARING_AUTO_EXECUTE', () => {
  it('登记于 profit_sharing 组：boolean、默认 false、可选', () => {
    const group = SETTING_GROUPS.find((g) => g.key === 'profit_sharing')!;
    const field = group.fields.find((f) => f.key === 'PROFIT_SHARING_AUTO_EXECUTE')!;
    expect(field).toBeDefined();
    expect(field.type).toBe('boolean');
    expect(field.defaultValue).toBe('false');
    expect(field.optional).toBe(true);
  });
});

describe('settings-catalog 员工通知推送双模式（direct | mono）', () => {
  it('NOTIFY_WECOM_DELIVERY_MODE 与 NOTIFY_BRAND_NAME 登记于 notify 组', () => {
    const notify = SETTING_GROUPS.find((g) => g.key === 'notify')!;
    const mode = notify.fields.find((f) => f.key === 'NOTIFY_WECOM_DELIVERY_MODE')!;
    expect(mode).toBeDefined();
    expect(mode.type).toBe('text');
    expect(mode.isSecret).toBe(false);
    expect(mode.optional).toBe(true);
    expect(mode.defaultValue).toBe('direct');
    expect(mode.options?.map((o) => o.value)).toEqual(['direct', 'mono']);

    const brand = notify.fields.find((f) => f.key === 'NOTIFY_BRAND_NAME')!;
    expect(brand).toBeDefined();
    expect(brand.type).toBe('text');
    expect(brand.isSecret).toBe(false);
    expect(brand.optional).toBe(true);
    expect(brand.placeholder).toBe('例如：美丽俱乐部');
  });
});

describe('settings-catalog 分账模式开关与分组域', () => {
  it('PROFIT_SHARING_FEE_BPS 登记于 wepay 组：number、默认 60、可选、帮助说明 bps 口径', () => {
    const wepay = SETTING_GROUPS.find((g) => g.key === 'wepay')!;
    const field = wepay.fields.find((f) => f.key === 'PROFIT_SHARING_FEE_BPS')!;
    expect(field).toBeDefined();
    expect(field.type).toBe('number');
    expect(field.isSecret).toBe(false);
    expect(field.defaultValue).toBe('60');
    expect(field.optional).toBe(true);
    expect(field.help).toContain('60 = 0.6%');
    expect(field.help).toContain('0 = 不收手续费');
    expect(field.help).toContain('到店券单');
    expect(field.help).toContain('0–10000');
  });

  it('WX_PAY_BRAND_SHARING_ENABLED 登记于 wepay 组：boolean、默认 false、可选、非密钥', () => {
    const wepay = SETTING_GROUPS.find((g) => g.key === 'wepay')!;
    const field = wepay.fields.find((f) => f.key === 'WX_PAY_BRAND_SHARING_ENABLED')!;
    expect(field).toBeDefined();
    expect(field.label).toBe('连锁品牌分账（品牌分账）');
    expect(field.type).toBe('boolean');
    expect(field.isSecret).toBe(false);
    expect(field.defaultValue).toBe('false');
    expect(field.optional).toBe(true);
    expect(field.help).toContain('WX_PAY_MODE=partner');
    expect(field.help).toContain('/v3/profitsharing/*');
    expect(field.help).toContain('/v3/brand/profitsharing/*');
  });

  it('profit_sharing 组迁入 payment 域（支付与分账参数 Tab），rules 域仍有其他分组', () => {
    const domainOf = (key: string) => SETTING_GROUPS.find((g) => g.key === key)?.domain;
    expect(domainOf('profit_sharing')).toBe('payment');
    expect(SETTING_GROUPS.some((g) => g.domain === 'rules')).toBe(true);
  });

  it('WX_PAY_SUB_MCH_ID label/help 区分普通服务商与连锁品牌两种口径', () => {
    const wepay = SETTING_GROUPS.find((g) => g.key === 'wepay')!;
    const field = wepay.fields.find((f) => f.key === 'WX_PAY_SUB_MCH_ID')!;
    expect(field.help).toContain('收款子商户号');
    expect(field.help).toContain('brand_mchid');
  });

  it('WX_PAY_SP_BRAND_MCH_NAME 为可选字段（仅开启品牌分账时才必填，由保存校验约束）', () => {
    const sp = SETTING_GROUPS.find((g) => g.key === 'wepay_sp')!;
    const field = sp.fields.find((f) => f.key === 'WX_PAY_SP_BRAND_MCH_NAME')!;
    expect(field.optional).toBe(true);
    expect(field.help).toContain('WX_PAY_BRAND_SHARING_ENABLED=true');
  });
});

describe('settings-catalog 主数据托管模式（masterdata 分组）', () => {
  const group = SETTING_GROUPS.find((g) => g.key === 'masterdata')!;

  it('分组归属 masterdata 域、kind=system、仅超管可见（权限域独立）', () => {
    expect(group).toBeDefined();
    expect(group.domain).toBe('masterdata');
    expect(group.kind).toBe('system');
    expect(group.label).toBe('主数据托管模式');
  });

  it('总开关 MASTER_DATA_SOURCE：options LOCAL/MONO、默认 LOCAL、可选', () => {
    const field = group.fields.find((f) => f.key === 'MASTER_DATA_SOURCE')!;
    expect(field).toBeDefined();
    expect(field.options?.map((o) => o.value)).toEqual(['LOCAL', 'MONO']);
    expect(field.defaultValue).toBe('LOCAL');
    expect(field.optional).toBe(true);
    expect(field.help).toContain('分域');
  });

  it('四个分域覆盖字段：options INHERIT/LOCAL/MONO、默认 INHERIT、可选', () => {
    const keys = [
      'MASTER_DATA_MODE_ORG_PERSON',
      'MASTER_DATA_MODE_STORE_DEALER',
      'MASTER_DATA_MODE_PRODUCT_DICT',
      'MASTER_DATA_MODE_GUIDE_STORE',
    ];
    for (const key of keys) {
      const field = group.fields.find((f) => f.key === key)!;
      expect(field, key).toBeDefined();
      expect(field.options?.map((o) => o.value)).toEqual(['INHERIT', 'LOCAL', 'MONO']);
      expect(field.defaultValue).toBe('INHERIT');
      expect(field.optional).toBe(true);
    }
  });

  it('既有 WECOM_ORG_SYNC_ENABLED 保持不动', () => {
    const wecom = SETTING_GROUPS.find((g) => g.key === 'wecom')!;
    expect(wecom.fields.some((f) => f.key === 'WECOM_ORG_SYNC_ENABLED')).toBe(true);
  });
});
