import { Form, Select } from 'antd';
import { useList } from '@refinedev/core';
import { StandardForm } from '../../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../../shared/components/StandardListPage/types';

/**
 * 区域码创建/编辑表单：名称 + 可选固定门店；code 由服务端生成（ac_ + 8 位 base36），不可手填。
 * storeId 非空 = 固定门店码（扫码直达本店）；空 = 全局就近匹配（V1 行为）。
 */
export function AreaCodeForm({ form, isEdit }: FormProps) {
  // 固定门店数据源：营业中门店（与批量生成门店码的候选口径一致）
  const { result } = useList({
    resource: 'store',
    pagination: { pageSize: 500 },
    filters: [{ field: 'status', operator: 'eq', value: 'ACTIVE' }],
  });
  const storeOptions = (result?.data ?? []).map((s) => ({
    label: s.name,
    value: s.id,
  }));

  const fields: FieldDefinition[] = [
    {
      key: 'name',
      label: '名称',
      type: 'input',
      required: true,
      placeholder: '如：门店立牌·杭州滨江 / 展架·城西银泰',
      maxLength: 50,
    },
    {
      key: 'storeId',
      label: '固定门店',
      type: 'custom',
      tooltip:
        '选门店 = 固定门店码：扫码直达本店活码（门店物料场景，一店最多一张）；留空 = 全局就近匹配（扫码人定位找最近门店）',
      render: () => (
        <Form.Item
          name="storeId"
          label="固定门店"
          tooltip="选门店 = 固定门店码：扫码直达本店活码（门店物料场景，一店最多一张）；留空 = 全局就近匹配"
          normalize={(v) => v ?? null}
        >
          <Select
            options={storeOptions}
            placeholder="留空 = 全局就近匹配"
            allowClear
            showSearch
            optionFilterProp="label"
          />
        </Form.Item>
      ),
    },
  ];
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
