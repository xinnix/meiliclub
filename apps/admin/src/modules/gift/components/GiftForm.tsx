import { Form, InputNumber } from 'antd';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';

const statusOptions = [
  { value: 'DRAFT', label: '草稿' },
  { value: 'ACTIVE', label: '上架' },
  { value: 'OFFLINE', label: '已下架' },
];

const fields: FieldDefinition[] = [
  {
    key: 'name',
    label: '礼品名称',
    type: 'input',
    required: true,
    rules: [{ max: 50, message: '名称最多50个字符' }],
  },
  {
    key: 'category',
    label: '分类',
    type: 'input',
    tooltip: '展示分类，如"周边"、"实物"',
  },
  {
    key: 'pointsPrice',
    label: '兑换积分',
    type: 'number',
    required: true,
    tooltip: '兑换所需积分（正整数）',
  },
  {
    key: 'cashPriceFen',
    label: '换购邮费（元）',
    type: 'custom',
    render: () => (
      <Form.Item
        name="cashPriceFen"
        label="换购邮费（元）"
        tooltip="0 = 纯积分兑换；>0 时用户需在积分外支付该金额（如 9.9 元邮费换购），走微信支付"
        getValueProps={(v) => ({ value: typeof v === 'number' ? v / 100 : v })}
        normalize={(v) => (v === null || v === undefined ? 0 : Math.round(v * 100))}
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
    key: 'stock',
    label: '库存',
    type: 'number',
    initialValue: 0,
    tooltip: '0 表示售罄不可兑换',
  },
  {
    key: 'description',
    label: '描述',
    type: 'textarea',
  },
  {
    key: 'coverImage',
    label: '封面图',
    type: 'upload',
  },
  {
    key: 'images',
    label: '更多图片',
    type: 'uploadMultiple',
  },
  {
    key: 'status',
    label: '状态',
    type: 'select',
    initialValue: 'DRAFT',
    options: statusOptions,
  },
  {
    key: 'sort',
    label: '排序',
    type: 'number',
    initialValue: 0,
    tooltip: '越小越靠前',
  },
];

export function GiftForm({ form, isEdit }: FormProps) {
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
