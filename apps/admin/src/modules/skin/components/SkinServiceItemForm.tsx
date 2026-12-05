import { Form, InputNumber, Select } from 'antd';
import { SKIN_CONCERN_OPTIONS } from '@meiliclub/shared';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';

const statusOptions = [
  { value: 'ACTIVE', label: '可推荐' },
  { value: 'ARCHIVED', label: '已归档' },
];

const fields: FieldDefinition[] = [
  {
    key: 'name',
    label: '项目名称',
    type: 'input',
    required: true,
    rules: [{ max: 60, message: '名称最多60个字符' }],
  },
  {
    key: 'category',
    label: '分类',
    type: 'input',
    tooltip: '如「清洁」「修护」「抗衰」，用于列表筛选',
  },
  {
    key: 'description',
    label: '项目描述',
    type: 'textarea',
    tooltip: '给顾问/用户看的一句话介绍',
  },
  {
    key: 'durationMin',
    label: '时长（分钟）',
    type: 'number',
    tooltip: '到店服务时长，0 或不填表示待定',
  },
  {
    key: 'priceFen',
    label: '价格（元）',
    type: 'custom',
    render: () => (
      <Form.Item
        name="priceFen"
        label="价格（元）"
        tooltip="以元为单位输入，系统内部以分存储"
        rules={[{ required: true, message: '请输入价格' }]}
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
    key: 'concerns',
    label: '适配困扰',
    type: 'custom',
    render: () => (
      <Form.Item
        name="concerns"
        label="适配困扰"
        tooltip="测肤报告按用户困扰标签优先推荐命中的项目（可多选）"
      >
        <Select
          mode="multiple"
          style={{ width: '100%' }}
          placeholder="选择该项目适配的肌肤困扰"
          options={SKIN_CONCERN_OPTIONS.map((c) => ({ value: c, label: c }))}
        />
      </Form.Item>
    ),
  },
  {
    key: 'coverImage',
    label: '封面图',
    type: 'upload',
  },
  {
    key: 'status',
    label: '状态',
    type: 'select',
    initialValue: 'ACTIVE',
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

export function SkinServiceItemForm({ form, isEdit }: FormProps) {
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
