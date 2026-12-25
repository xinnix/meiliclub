import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';

const statusOptions = [
  { value: 'ACTIVE', label: '启用' },
  { value: 'ARCHIVED', label: '停用' },
];

const fields: FieldDefinition[] = [
  {
    key: 'name',
    label: '分类名称',
    type: 'input',
    required: true,
    placeholder: '如「面部精华」「洁面套组」',
    rules: [{ max: 30, message: '名称最多30个字符' }],
  },
  {
    key: 'sort',
    label: '排序',
    type: 'number',
    initialValue: 0,
    tooltip: '越小越靠前',
  },
  {
    key: 'status',
    label: '状态',
    type: 'select',
    initialValue: 'ACTIVE',
    options: statusOptions,
  },
];

export function ProductCategoryForm({ form, isEdit }: FormProps) {
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
