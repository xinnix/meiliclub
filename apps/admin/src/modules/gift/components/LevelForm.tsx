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
    key: 'minPaidAmountFen',
    label: '累计消费门槛（元）',
    type: 'number',
    required: true,
    tooltip: '累计支付达到该金额（元）即匹配此等级，系统内部以分存储',
    render: () => (
      <Form.Item
        name="minPaidAmountFen"
        label="累计消费门槛（元）"
        rules={[{ required: true, message: '请输入消费门槛' }]}
        getValueProps={(v) => ({ value: typeof v === 'number' ? v / 100 : v })}
        normalize={(v) => Math.round(v * 100)}
      >
        <InputNumber
          min={0}
          precision={2}
          style={{ width: '100%' }}
          placeholder="0.00"
          addonAfter="元"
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
