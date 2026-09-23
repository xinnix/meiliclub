import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';

const statusOptions = [
  { value: 'DRAFT', label: '草稿' },
  { value: 'ACTIVE', label: '启用' },
  { value: 'ARCHIVED', label: '停用' },
];

const fields: FieldDefinition[] = [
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
    tooltip: '0 元兑换的目标商品（需在售）',
  },
  {
    key: 'totalCount',
    label: '发放上限',
    type: 'number',
    tooltip: '留空表示不限量；达到上限后销售端不可再发',
  },
  {
    key: 'validDays',
    label: '有效天数',
    type: 'number',
    required: true,
    initialValue: 7,
    tooltip: '发放后 N 天内可兑换，过期自动失效',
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

export function CouponTemplateForm({ form, isEdit }: FormProps) {
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
