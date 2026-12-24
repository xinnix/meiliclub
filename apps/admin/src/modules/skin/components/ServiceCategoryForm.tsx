import { Form, Select } from 'antd';
import { useList } from '@refinedev/core';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';

interface CategoryOption {
  id: string;
  name: string;
  parentId: string | null;
}

const statusOptions = [
  { value: 'ACTIVE', label: '启用' },
  { value: 'ARCHIVED', label: '停用' },
];

export function ServiceCategoryForm({ form, isEdit }: FormProps) {
  const { result } = useList({
    resource: 'serviceCategory',
    pagination: { pageSize: 200 },
  });
  const parents = ((result?.data ?? []) as unknown as CategoryOption[]).filter((c) => !c.parentId);

  const fields: FieldDefinition[] = [
    {
      key: 'name',
      label: '分类名称',
      type: 'input',
      required: true,
      rules: [{ max: 30, message: '名称最多30个字符' }],
    },
    {
      key: 'parentId',
      label: '上级分类',
      type: 'custom',
      render: () => (
        <Form.Item
          name="parentId"
          label="上级分类"
          tooltip="不选=一级分类；二级分类请选择对应的一级分类"
          normalize={(v) => v ?? null}
        >
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="不选则新建一级分类"
            options={parents.map((p) => ({ value: p.id, label: p.name }))}
          />
        </Form.Item>
      ),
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

  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
