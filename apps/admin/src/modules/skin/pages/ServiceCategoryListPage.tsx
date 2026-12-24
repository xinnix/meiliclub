import { StandardListPage } from '../../../shared/components/StandardListPage';
import { ServiceCategoryForm } from '../components/ServiceCategoryForm';
import { serviceCategoryColumns, type ServiceCategoryRecord } from './serviceCategoryColumns';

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
