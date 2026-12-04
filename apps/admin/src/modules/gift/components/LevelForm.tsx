import { Form, InputNumber, Select } from 'antd';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';

const fields: FieldDefinition[] = [
  {
    key: 'name',
    label: '等级名称',
    type: 'input',
    required: true,
    rules: [{ max: 30, message: '名称最多30个字符' }],
  },
  {
    key: 'minGrowthValue',
    label: '成长值门槛',
    type: 'custom',
    render: () => (
      <Form.Item
        name="minGrowthValue"
        label="成长值门槛"
        tooltip="本期成长值达到该数值即匹配此等级（1 元实付 = N 成长值，N 在平台参数「会员成长值」里配置）"
        rules={[{ required: true, message: '请输入成长值门槛' }]}
      >
        <InputNumber
          min={0}
          precision={0}
          style={{ width: '100%' }}
          placeholder="0"
          addonAfter="成长值"
        />
      </Form.Item>
    ),
  },
  {
    key: 'icon',
    label: '等级图标',
    type: 'upload',
  },
  {
    key: 'benefits',
    label: '等级权益',
    type: 'custom',
    tooltip: '每行一条权益文案，展示在小程序等级卡片',
    render: () => (
      <Form.Item name="benefits" label="等级权益" tooltip="每行一条权益文案">
        <Select
          mode="tags"
          style={{ width: '100%' }}
          open={false}
          tokenSeparators={['\n']}
          placeholder="输入权益后按回车添加"
        />
      </Form.Item>
    ),
  },
  {
    key: 'sort',
    label: '排序',
    type: 'number',
    initialValue: 0,
  },
  {
    key: 'isActive',
    label: '启用',
    type: 'switch',
    initialValue: true,
    tooltip: '停用的等级不参与用户等级匹配',
  },
];

export function LevelForm({ form, isEdit }: FormProps) {
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
