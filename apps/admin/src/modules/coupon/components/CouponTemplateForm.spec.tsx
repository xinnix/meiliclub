import { describe, expect, it } from 'vitest';
import { couponTemplateFields } from './couponTemplateFields';
import { couponTemplateColumns, type CouponTemplateRecord } from '../pages/couponTemplateColumns';

/** 报告入口映射的 admin 配置守卫：表单字段（ACTIVE 项目下拉 + 清空写 null）与列表列 */
describe('券模板关联服务项目', () => {
  const field = couponTemplateFields.find((f) => f.key === 'serviceItemId');

  it('表单有「关联服务项目」下拉，数据源为 ACTIVE 的 skinServiceItem 且可空', () => {
    expect(field).toMatchObject({
      label: '关联服务项目',
      type: 'select',
      resource: 'skinServiceItem',
      resourceFilter: { field: 'status', value: 'ACTIVE' },
    });
    expect(field?.required).toBeFalsy();
    expect(field?.showCondition?.('STORE_VISIT')).toBe(true);
    expect(field?.showCondition?.('REDEEM')).toBe(false);
  });

  it('清空下拉归一为 null（能解除已有关联）', () => {
    expect(field?.normalize?.(undefined)).toBe(null);
    expect(field?.normalize?.('si1')).toBe('si1');
  });

  it('列表页有展示关联项目名的列', () => {
    const column = couponTemplateColumns.find((c) => c.key === 'serviceItem');
    const render = column?.render;
    const record = (serviceItem: { id: string; name: string } | null) =>
      ({ serviceItem }) as CouponTemplateRecord;

    expect(column?.title).toBe('关联服务项目');
    expect(render?.('', record({ id: 'si1', name: '屏障修护护理' }), 0)).toBe('屏障修护护理');
    expect(render?.('', record(null), 0)).toBe('-');
  });
});
