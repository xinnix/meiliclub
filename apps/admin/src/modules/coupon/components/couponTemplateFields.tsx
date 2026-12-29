import { DatePicker, Form, InputNumber } from 'antd';
import dayjs from 'dayjs';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import { ApplyScopeIdsField } from './ApplyScopeIdsField';

const statusOptions = [
  { value: 'DRAFT', label: '草稿' },
  { value: 'ACTIVE', label: '启用' },
  { value: 'ARCHIVED', label: '停用' },
];

const kindOptions = [
  { value: 'MALL_DISCOUNT', label: '商城抵扣券（支持满减 / 0 元免兑）' },
  { value: 'STORE_VISIT', label: '到店券（先入包后选店 → 到店核销）' },
  { value: 'REDEEM', label: '兑换卡（0 元兑换单商品）' },
];

const applyScopeTypeOptions = [
  { value: 'ALL', label: '全场商品可用' },
  { value: 'CATEGORY', label: '指定分类可用' },
  { value: 'PRODUCT', label: '指定商品可用' },
];

const validityTypeOptions = [
  { value: 'RELATIVE_DAYS', label: '领取后 N 天有效' },
  { value: 'FIXED_RANGE', label: '固定起止日期有效' },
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
  options: { required?: boolean; showForKind?: 'STORE_VISIT' | 'MALL_DISCOUNT'; min?: number } = {},
): FieldDefinition {
  const targetKind = options.showForKind ?? 'STORE_VISIT';
  return {
    key,
    label,
    type: 'custom',
    required: options.required,
    watchDependency: 'kind',
    showCondition: (value) => value === targetKind,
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
          min={options.min ?? 0}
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
    label: '券名',
    type: 'input',
    required: true,
    rules: [{ max: 50, message: '名称最多50个字符' }],
    tooltip: '顾客在新人礼页、券包与下单确认页看到的优惠券名称',
  },
  {
    key: 'kind',
    label: '券型',
    type: 'select',
    required: true,
    initialValue: 'REDEEM',
    options: kindOptions,
    tooltip:
      '商城抵扣券可在下单确认页抵扣部分金额或 0 元免兑；到店券支持先领入包、用前选店核销；兑换卡为指定单品 0 元直兑',
  },
  {
    key: 'productId',
    label: '绑定商品',
    type: 'select',
    required: false,
    resource: 'product',
    resourceFilter: { field: 'status', value: 'ACTIVE' },
    normalize: (value) => value ?? null,
    watchDependency: 'kind',
    showCondition: (value) => value !== 'MALL_DISCOUNT',
    tooltip: '兑换卡（REDEEM）必填，0 元兑换目标商品；到店券可选用作展示',
  },
  // ─── 商城抵扣券（MALL_DISCOUNT）专属配置 ──────────────────────
  {
    key: 'applyScopeType',
    label: '适用范围',
    type: 'select',
    required: true,
    initialValue: 'ALL',
    options: applyScopeTypeOptions,
    watchDependency: 'kind',
    showCondition: (value) => value === 'MALL_DISCOUNT',
    tooltip: '控制商城抵扣券在下单结算时可抵扣的商品范围',
  },
  {
    key: 'applyScopeIds',
    label: '适用对象',
    type: 'custom',
    render: (_field, form) => <ApplyScopeIdsField form={form} />,
  },
  yuanField('minOrderFen', '使用门槛（元）', '适用商品总额满该金额才可用；填 0 表示无门槛立减', {
    showForKind: 'MALL_DISCOUNT',
  }),
  yuanField(
    'discountFen',
    '抵扣金额（元）',
    '单次下单最高抵扣金额；当面额 ≥ 商品价格时可直接 0 元免费兑换（跳过微信支付）',
    { required: true, showForKind: 'MALL_DISCOUNT', min: 0.01 },
  ),
  // ─── 到店券（STORE_VISIT）专属配置 ────────────────────────────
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
    showCondition: (value) => value === 'STORE_VISIT' || value === 'MALL_DISCOUNT',
    tooltip: '每个用户可领取的张数；0 表示不限（默认 1）',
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
  // ─── 通用发放与有效期配置 ─────────────────────────────────────
  {
    key: 'totalCount',
    label: '发放上限',
    type: 'number',
    tooltip: '留空表示不限量；达到上限后不可再领取/发放',
  },
  {
    key: 'validityType',
    label: '有效期方式',
    type: 'select',
    initialValue: 'RELATIVE_DAYS',
    options: validityTypeOptions,
    tooltip: '「领取后 N 天」自领包/发券时刻起算固化；「固定起止日期」所有用户共用同一过期日',
  },
  {
    key: 'validDays',
    label: '有效天数',
    type: 'number',
    required: true,
    initialValue: 30,
    watchDependency: 'validityType',
    showCondition: (value) => value !== 'FIXED_RANGE',
    tooltip: '发放/领包后 N 天内有效，过期自动失效（选店不续期）',
  },
  {
    key: 'validStartAt',
    label: '固定有效期开始',
    type: 'custom',
    watchDependency: 'validityType',
    showCondition: (value) => value === 'FIXED_RANGE',
    render: () => (
      <Form.Item
        name="validStartAt"
        label="固定有效期开始"
        rules={[{ required: true, message: '请选择开始时间' }]}
        getValueProps={(v) => ({ value: v ? dayjs(v) : null })}
        normalize={(v) => (v ? dayjs(v).toISOString() : null)}
      >
        <DatePicker showTime style={{ width: '100%' }} />
      </Form.Item>
    ),
  },
  {
    key: 'validEndAt',
    label: '固定有效期截止',
    type: 'custom',
    watchDependency: 'validityType',
    showCondition: (value) => value === 'FIXED_RANGE',
    render: () => (
      <Form.Item
        name="validEndAt"
        label="固定有效期截止"
        rules={[{ required: true, message: '请选择截止时间' }]}
        getValueProps={(v) => ({ value: v ? dayjs(v) : null })}
        normalize={(v) => (v ? dayjs(v).toISOString() : null)}
      >
        <DatePicker showTime style={{ width: '100%' }} />
      </Form.Item>
    ),
  },
  {
    key: 'status',
    label: '状态',
    type: 'select',
    options: statusOptions,
    initialValue: 'DRAFT',
    tooltip: '停用后不可再发放，已发放的卡仍可兑换/选店使用',
  },
  {
    key: 'sort',
    label: '排序',
    type: 'number',
    initialValue: 0,
    tooltip: '越小越靠前',
  },
];
