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
