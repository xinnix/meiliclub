import { useMemo } from 'react';
import { Space, Button, message, Typography, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useNavigate } from 'react-router-dom';
import { isSuperAdminUser } from '@meiliclub/shared';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { useAuth } from '../../../shared/auth';
import { ProductForm } from '../components/ProductForm';
import { stripProductSubmitValues } from '../components/productSubmit';
import { ProductStatusTag } from '../components/ProductStatusTag';
import { useUpdate } from '@refinedev/core';

const billingCycleLabels: Record<string, string> = {
  ONE_TIME: '一次性',
  MONTHLY: '月付',
  YEARLY: '年付',
  LIFETIME: '终身',
};

/** 未单独配置商品阈值时的兜底展示阈值（与库存管理全局默认 5 同口径） */
const DEFAULT_LOW_STOCK_THRESHOLD = 5;

interface ProductRecord {
  id: string;
  name: string;
  slug: string;
  priceFen: number;
  originalPriceFen?: number;
  billingCycle: string;
  category?: string;
  status: string;
  stock?: number | null;
  lowStockThreshold?: number | null;
  marketingOnly?: boolean;
  displayOnly?: boolean;
  sort: number;
  createdAt: string;
  [key: string]: unknown;
}

export function ProductListPage() {
  const { mutate: updateProduct } = useUpdate();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canReadInventory =
    isSuperAdminUser(user) || (user?.permissions ?? []).includes('inventory:read');

  const columns = useMemo<ColumnType<ProductRecord>[]>(() => {
    const goInventory = (record: ProductRecord) => {
      navigate(`/products?tab=inventory&keyword=${encodeURIComponent(record.name)}`);
    };

    return [
      { title: '商品名称', dataIndex: 'name', key: 'name', width: 200 },
      { title: '标识', dataIndex: 'slug', key: 'slug', width: 140 },
      {
        title: '价格',
        dataIndex: 'priceFen',
        key: 'priceFen',
        width: 120,
        render: (val: number, record: ProductRecord) => (
          <span>
            ¥{(val / 100).toFixed(2)}
            {record.originalPriceFen ? (
              <Typography.Text delete type="secondary" style={{ marginLeft: 6, fontSize: 12 }}>
                ¥{(record.originalPriceFen / 100).toFixed(2)}
              </Typography.Text>
            ) : null}
          </span>
        ),
      },
      {
        title: '计费周期',
        dataIndex: 'billingCycle',
        key: 'billingCycle',
        width: 100,
        render: (val: string) => billingCycleLabels[val] || val,
      },
      {
        title: '分类',
        dataIndex: 'category',
        key: 'category',
        width: 100,
        render: (val: string) => val || '-',
      },
      {
        title: '库存',
        dataIndex: 'stock',
        key: 'stock',
        width: 130,
        render: (val: number | null | undefined, record: ProductRecord) => {
          const threshold = record.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD;
          let content;
          if (val == null) {
            content = <Tag>不限</Tag>;
          } else if (val === 0) {
            content = <Tag color="red">售罄</Tag>;
          } else {
            const isLow = val <= threshold;
            content = (
              <span>
                {val}
                {isLow && (
                  <Tag color="orange" style={{ marginLeft: 6 }}>
                    低库存
                  </Tag>
                )}
              </span>
            );
          }
          if (!canReadInventory) return content;
          return (
            <Button
              type="link"
              size="small"
              style={{ padding: 0, height: 'auto' }}
              onClick={() => goInventory(record)}
            >
              {content}
            </Button>
          );
        },
      },
      {
        title: '状态',
        dataIndex: 'status',
        key: 'status',
        width: 80,
        render: (val: string) => <ProductStatusTag status={val} />,
      },
      {
        title: '标记',
        dataIndex: 'marketingOnly',
        key: 'marketingOnly',
        width: 150,
        render: (val: boolean | undefined, record: ProductRecord) =>
          val || record.displayOnly ? (
            <Space size={4}>
              {record.displayOnly ? <Tag color="orange">仅展示</Tag> : null}
              {val ? <Tag color="purple">营销辅助</Tag> : null}
            </Space>
          ) : (
            <Typography.Text type="secondary">-</Typography.Text>
          ),
      },
      { title: '排序', dataIndex: 'sort', key: 'sort', width: 60 },
    ];
  }, [canReadInventory, navigate]);

  return (
    <StandardListPage<ProductRecord>
      resource="product"
      title="商品管理"
      columns={columns}
      formComponent={ProductForm}
      formLayoutMode="drawer"
      formWidth={720}
      showDefaultRowActions
      onBeforeSubmit={(values, ctx) => stripProductSubmitValues(values, ctx.isEdit)}
      searchFields={[{ field: 'search', placeholder: '搜索商品名称/标识' }]}
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          options: [
            { value: 'DRAFT', label: '草稿' },
            { value: 'ACTIVE', label: '上架' },
            { value: 'ARCHIVED', label: '已下架' },
          ],
        },
        {
          field: 'billingCycle',
          type: 'select',
          placeholder: '计费周期',
          options: [
            { value: 'ONE_TIME', label: '一次性' },
            { value: 'MONTHLY', label: '月付' },
            { value: 'YEARLY', label: '年付' },
            { value: 'LIFETIME', label: '终身' },
          ],
        },
        {
          field: 'marketingOnly',
          type: 'select',
          placeholder: '营销辅助品',
          width: 140,
          options: [{ value: true, label: '营销辅助品' }],
        },
      ]}
      permissions={{
        create: 'product:create',
        update: 'product:update',
        delete: 'product:delete',
      }}
      renderRowActions={(record) => (
        <Space size="small">
          {record.status === 'DRAFT' && (
            <Button
              size="small"
              type="link"
              onClick={() =>
                updateProduct(
                  {
                    resource: 'product',
                    id: record.id,
                    meta: { action: 'update' },
                    values: { status: 'ACTIVE' },
                  },
                  { onSuccess: () => message.success('商品已上架') },
                )
              }
            >
              上架
            </Button>
          )}
          {record.status === 'ACTIVE' && (
            <Button
              size="small"
              type="link"
              onClick={() =>
                updateProduct(
                  {
                    resource: 'product',
                    id: record.id,
                    meta: { action: 'update' },
                    values: { status: 'ARCHIVED' },
                  },
                  { onSuccess: () => message.success('商品已下架') },
                )
              }
            >
              下架
            </Button>
          )}
        </Space>
      )}
    />
  );
}
