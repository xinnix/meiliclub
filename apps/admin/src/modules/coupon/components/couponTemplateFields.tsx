import { Form, InputNumber } from 'antd';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';

const statusOptions = [
  { value: 'DRAFT', label: '草稿' },
  { value: 'ACTIVE', label: '启用' },
  { value: 'ARCHIVED', label: '停用' },
];

const kindOptions = [
  { value: 'REDEEM', label: '兑换卡（0 元兑换商品）' },
  { value: 'STORE_VISIT', label: '到店券（领券选店 → 到店核销）' },
];

const storeScopeTypeOptions = [
  { value: 'ALL', label: '全部门店' },
  { value: 'LIST', label: '指定门店' },
];

/** 分存储的金额字段：表单按元展示（与 ProductForm 同口径） */
function yuanField(
  key: string,
  label: string,
  tooltip: string,
  options: { required?: boolean } = {},
): FieldDefinition {
  return {
    key,
    label,
    type: 'custom',
    required: options.required,
    watchDependency: 'kind',
    showCondition: (value) => value === 'STORE_VISIT',
    render: () => (
      <Form.Item
        name={key}
        label={label}
        tooltip={tooltip}
        rules={options.required ? [{ required: true, message: `请输入${label}` }] : undefined}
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
  };
}

export const couponTemplateFields: FieldDefinition[] = [
  {
    key: 'name',
    label: '卡名',
    type: 'input',
    required: true,
    rules: [{ max: 50, message: '名称最多50个字符' }],
    tooltip: '销售侧边栏与客户落地页看到的卡种名称，如「老客专享 · 冷萃咖啡液」',
  },
  {
    key: 'productId',
    label: '绑定商品',
    type: 'select',
    required: true,
    resource: 'product',
    resourceFilter: { field: 'status', value: 'ACTIVE' },
    tooltip: '0 元兑换的目标商品（需在售）；到店券用作服务项目展示',
  },
  {
    key: 'kind',
    label: '券型',
    type: 'select',
    required: true,
    initialValue: 'REDEEM',
    options: kindOptions,
    tooltip: '存量兑换卡选「兑换卡」；到店服务券选「到店券」，选中后填入门店应结等字段',
  },
  {
    key: 'serviceItemId',
    label: '关联服务项目',
    type: 'select',
    resource: 'skinServiceItem',
    resourceFilter: { field: 'status', value: 'ACTIVE' },
    placeholder: '不关联（留空）',
    // 清空下拉时传 null 而不是 undefined，才能解除已有关联
    normalize: (value) => value ?? null,
    watchDependency: 'kind',
    showCondition: (value) => value === 'STORE_VISIT',
    tooltip: '测肤报告到店项目点「领到店体验券」时按此预选券模板；留空 = 不关联',
  },
  yuanField(
    'displayPriceFen',
    '服务展示价（元）',
    '券面展示价值（到店单原价 /「价值 ¥X」来源）；兑换卡不适用，留 0',
  ),
  yuanField(
    'storeSettlementFen',
    '门店应结（元）',
    '到店券核销后写入门店应结凭证的金额；兑换卡不适用，留 0',
  ),
  {
    key: 'perUserLimit',
    label: '每人限领',
    type: 'number',
    initialValue: 1,
    min: 0,
    max: 1000,
    watchDependency: 'kind',
    showCondition: (value) => value === 'STORE_VISIT',
    tooltip: '每个用户可领取的张数；0 表示不限（到店券默认 1）',
  },
  {
    key: 'storeScopeType',
    label: '门店范围',
    type: 'select',
    initialValue: 'ALL',
    options: storeScopeTypeOptions,
    watchDependency: 'kind',
    showCondition: (value) => value === 'STORE_VISIT',
    tooltip: '到店券可领取/核销的门店范围；兑换卡不适用',
  },
  {
    key: 'storeScopeIds',
    label: '指定门店',
    type: 'multiSelect',
    resource: 'store',
    resourceFilter: { field: 'status', value: 'ACTIVE' },
    required: true,
    placeholder: '选择可领取本券的门店',
    watchDependency: 'storeScopeType',
    showCondition: (value) => value === 'LIST',
    tooltip: '门店范围为「指定门店」时生效',
  },
  {
    key: 'totalCount',
    label: '发放上限',
    type: 'number',
    tooltip: '留空表示不限量；达到上限后不可再领取/发放',
  },
  {
    key: 'validDays',
    label: '有效天数',
    type: 'number',
    required: true,
    initialValue: 30,
    tooltip: '发放后 N 天内可兑换/可到店，过期自动失效',
  },
  {
    key: 'status',
    label: '状态',
    type: 'select',
    options: statusOptions,
    initialValue: 'DRAFT',
    tooltip: '停用后不可再发放，已发放的卡仍可兑换',
  },
  {
    key: 'sort',
    label: '排序',
    type: 'number',
    initialValue: 0,
    tooltip: '越小越靠前',
  },
];
