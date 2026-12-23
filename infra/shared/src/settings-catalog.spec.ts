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
