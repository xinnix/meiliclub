import { Button, message } from 'antd';
import { useUpdate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { ProductCategoryForm } from '../components/ProductCategoryForm';
import { productCategoryColumns, type ProductCategoryRecord } from './productCategoryColumns';

/**
 * 商城商品分类管理（嵌入「商品与服务 → 商城商品」子 Segmented）。
 * 被商品或分账规则引用的分类后端拒绝删除并返回明确提示，引导改为停用（ARCHIVED）。
 */
export function ProductCategoryListPage() {
  const { mutate: updateCategory } = useUpdate();

  return (
    <StandardListPage<ProductCategoryRecord>
      resource="productCategory"
      title="商品分类"
      columns={productCategoryColumns}
      formComponent={ProductCategoryForm}
      formWidth={520}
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
        create: 'productCategory:create',
        update: 'productCategory:update',
        delete: 'productCategory:delete',
      }}
      renderRowActions={(record) => (
        <Button
          size="small"
          type="link"
          onClick={() =>
            updateCategory(
              {
                resource: 'productCategory',
                id: record.id,
                meta: { action: 'update' },
                values: { status: record.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE' },
              },
              {
                onSuccess: () =>
                  message.success(record.status === 'ACTIVE' ? '分类已停用' : '分类已启用'),
              },
            )
          }
        >
          {record.status === 'ACTIVE' ? '停用' : '启用'}
        </Button>
      )}
    />
  );
}
