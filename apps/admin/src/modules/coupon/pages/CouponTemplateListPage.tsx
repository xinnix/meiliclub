import { Space, Button, message } from 'antd';
import { useUpdate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { CouponTemplateForm } from '../components/CouponTemplateForm';
import { couponTemplateColumns, type CouponTemplateRecord } from './couponTemplateColumns';

export function CouponTemplateListPage() {
  const { mutate: updateTemplate } = useUpdate();

  return (
    <StandardListPage<CouponTemplateRecord>
      resource="coupon.template"
      title="券模板管理（商城抵扣券 / 到店券 / 兑换卡）"
      columns={couponTemplateColumns}
      formComponent={CouponTemplateForm}
      formLayoutMode="drawer"
      formWidth={680}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索券模板名称' }]}
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          options: [
            { value: 'DRAFT', label: '草稿' },
            { value: 'ACTIVE', label: '启用' },
            { value: 'ARCHIVED', label: '停用' },
          ],
        },
        {
          field: 'kind',
          type: 'select',
          placeholder: '券型',
          options: [
            { value: 'MALL_DISCOUNT', label: '商城抵扣券' },
            { value: 'STORE_VISIT', label: '到店券' },
            { value: 'REDEEM', label: '兑换卡' },
          ],
        },
      ]}
      permissions={{
        create: 'coupon:create',
        update: 'coupon:update',
        delete: 'coupon:delete',
      }}
      renderRowActions={(record) => (
        <Space size="small">
          {record.status === 'DRAFT' && (
            <Button
              size="small"
              type="link"
              onClick={() =>
                updateTemplate(
                  {
                    resource: 'coupon.template',
                    id: record.id,
                    meta: { action: 'update' },
                    values: { status: 'ACTIVE' },
                  },
                  { onSuccess: () => message.success('已启用，销售端可发放') },
                )
              }
            >
              启用
            </Button>
          )}
          {record.status === 'ACTIVE' && (
            <Button
              size="small"
              type="link"
              onClick={() =>
                updateTemplate(
                  {
                    resource: 'coupon.template',
                    id: record.id,
                    meta: { action: 'update' },
                    values: { status: 'ARCHIVED' },
                  },
                  { onSuccess: () => message.success('已停用（已发放的卡仍可兑换）') },
                )
              }
            >
              停用
            </Button>
          )}
        </Space>
      )}
    />
  );
}
