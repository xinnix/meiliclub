import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';

const statusOptions = [
  { value: 'ACTIVE', label: '营业中' },
  { value: 'INACTIVE', label: '已停业' },
];

const fields: FieldDefinition[] = [
  {
    key: 'name',
    label: '门店名称',
    type: 'input',
    required: true,
    rules: [{ max: 50, message: '名称最多50个字符' }],
    tooltip: '如「美丽俱乐部·滨江店」，小程序订单「到店自提」会展示',
  },
  {
    key: 'code',
    label: '门店编码',
    type: 'input',
    tooltip: '可选，报表/对接用，需唯一',
  },
  {
    key: 'address',
    label: '门店地址',
    type: 'input',
    rules: [{ max: 200, message: '地址最多200个字符' }],
    tooltip: '小程序订单详情「到店自提」展示用',
  },
  {
    key: 'phone',
    label: '联系电话',
    type: 'input',
    rules: [{ max: 20, message: '电话最多20个字符' }],
  },
  {
    key: 'status',
    label: '状态',
    type: 'select',
    initialValue: 'ACTIVE',
    options: statusOptions,
    tooltip: '停业后收银台不可开单，历史订单保留',
  },
  {
    key: 'sort',
    label: '排序',
    type: 'number',
    initialValue: 0,
    tooltip: '越小越靠前',
  },
  {
    key: 'remark',
    label: '备注',
    type: 'textarea',
    rules: [{ max: 500, message: '备注最多500个字符' }],
  },
];

export function StoreForm({ form, isEdit }: FormProps) {
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
