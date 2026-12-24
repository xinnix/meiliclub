import { Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { ServiceCategoryForm } from '../components/ServiceCategoryForm';

interface ServiceCategoryRecord {
  id: string;
  name: string;
  parentId?: string | null;
  parent?: { id: string; name: string } | null;
  sort: number;
  status: string;
  _count?: { serviceItems?: number };
  [key: string]: unknown;
}

export const serviceCategoryColumns: ColumnType<ServiceCategoryRecord>[] = [
  { title: '分类名称', dataIndex: 'name', key: 'name', width: 180 },
  {
    title: '层级',
    key: 'level',
    width: 180,
    render: (_, record) =>
      record.parentId ? (
        <Tag color="purple">二级 · {record.parent?.name || record.parentId}</Tag>
      ) : (
        <Tag color="blue">一级分类</Tag>
      ),
  },
  {
    title: '服务数',
    key: 'serviceItems',
    width: 90,
    render: (_, record) => record._count?.serviceItems ?? 0,
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 90,
    render: (val: string) => (val === 'ACTIVE' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>),
  },
  { title: '排序', dataIndex: 'sort', key: 'sort', width: 70 },
];

export function ServiceCategoryListPage() {
  return (
    <StandardListPage<ServiceCategoryRecord>
      resource="serviceCategory"
      title="服务分类"
      columns={serviceCategoryColumns}
      formComponent={ServiceCategoryForm}
      formWidth={560}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索分类名称' }]}
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          options: [
            { value: 'ACTIVE', label: '启用' },
            { value: 'ARCHIVED', label: '停用' },
          ],
        },
      ]}
      permissions={{
        create: 'skinServiceItem:create',
        update: 'skinServiceItem:update',
        delete: 'skinServiceItem:delete',
      }}
    />
  );
}
