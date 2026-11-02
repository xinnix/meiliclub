import { Space, Button, message } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useUpdate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { CouponTemplateForm } from '../components/CouponTemplateForm';
import { CouponTemplateStatusTag } from '../components/CouponStatusTag';
import type { LooseValue } from '../../../types/api';

interface CouponTemplateRecord {
  id: string;
  name: string;
  product: { id: string; name: string; priceFen: number; coverImage?: string | null };
  totalCount: number | null;
  validDays: number;
  status: string;
  sort: number;
  coupons: unknown[];
  [key: string]: unknown;
}

const columns: ColumnType<CouponTemplateRecord>[] = [
  { title: '卡名', dataIndex: 'name', key: 'name', width: 200 },
  {
    title: '绑定商品',
    key: 'product',
    width: 180,
    render: (_v, record) => {
      const p = (record as LooseValue).product;
      return p?.name ? `${p.name} · ¥${((p.priceFen ?? 0) / 100).toFixed(0)}` : '-';
    },
  },
  {
    title: '已发/上限',
    key: 'issued',
    width: 100,
    render: (_v, record) => {
      const issued = Array.isArray((record as LooseValue).coupons)
        ? (record as LooseValue).coupons.length
        : 0;
      return record.totalCount == null ? `${issued}/∞` : `${issued}/${record.totalCount}`;
    },
  },
  {
    title: '有效天数',
    dataIndex: 'validDays',
    key: 'validDays',
    width: 90,
    render: (v: number) => `${v} 天`,
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 80,
    render: (val: string) => <CouponTemplateStatusTag status={val} />,
  },
  { title: '排序', dataIndex: 'sort', key: 'sort', width: 60 },
];

export function CouponTemplateListPage() {
  const { mutate: updateTemplate } = useUpdate();

  return (
    <StandardListPage<CouponTemplateRecord>
      resource="coupon.template"
      title="兑换卡"
      columns={columns}
      formComponent={CouponTemplateForm}
      formWidth={640}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索卡名' }]}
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
