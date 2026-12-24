import { Space, Button, Tag, Typography, message } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useUpdate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { SkinServiceItemForm } from '../components/SkinServiceItemForm';

interface SkinServiceItemRecord {
  id: string;
  name: string;
  category?: string | null;
  categoryName?: string | null;
  durationMin?: number | null;
  priceFen: number;
  originalPriceFen?: number | null;
  storeCount?: number;
  concerns?: string[];
  status: string;
  sort: number;
  createdAt: string;
  [key: string]: unknown;
}

const columns: ColumnType<SkinServiceItemRecord>[] = [
  { title: '项目名称', dataIndex: 'name', key: 'name', width: 200 },
  {
    title: '分类',
    key: 'category',
    width: 120,
    render: (_, record) => record.categoryName || record.category || '-',
  },
  {
    title: '价格',
    key: 'priceFen',
    width: 180,
    render: (_, record) => (
      <Space size={6}>
        <Typography.Text strong>¥{(record.priceFen / 100).toFixed(2)}</Typography.Text>
        {record.originalPriceFen != null && record.originalPriceFen > record.priceFen && (
          <Typography.Text type="secondary" delete>
            ¥{(record.originalPriceFen / 100).toFixed(2)}
          </Typography.Text>
        )}
      </Space>
    ),
  },
  {
    title: '适用门店',
    dataIndex: 'storeCount',
    key: 'storeCount',
    width: 100,
    render: (val: number | undefined) =>
      val && val > 0 ? <Tag color="purple">{val} 家</Tag> : <Tag>不限制</Tag>,
  },
  {
    title: '时长',
    dataIndex: 'durationMin',
    key: 'durationMin',
    width: 80,
    render: (val: number | null) => (val ? `${val} 分钟` : '-'),
  },
  {
    title: '适配困扰',
    dataIndex: 'concerns',
    key: 'concerns',
    width: 220,
    render: (val: string[] | null) =>
      val?.length ? (
        <Space size={4} wrap>
          {val.map((c) => (
            <Tag key={c} color="orange">
              {c}
            </Tag>
          ))}
        </Space>
      ) : (
        '-'
      ),
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 90,
    render: (val: string) =>
      val === 'ACTIVE' ? <Tag color="green">可推荐</Tag> : <Tag>已归档</Tag>,
  },
  { title: '排序', dataIndex: 'sort', key: 'sort', width: 70 },
];

export function SkinServiceItemListPage() {
  const { mutate: updateItem } = useUpdate();

  return (
    <StandardListPage<SkinServiceItemRecord>
      resource="skinServiceItem"
      title="护肤服务"
      columns={columns}
      formComponent={SkinServiceItemForm}
      formWidth={680}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索项目名称/分类' }]}
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          options: [
            { value: 'ACTIVE', label: '可推荐' },
            { value: 'ARCHIVED', label: '已归档' },
          ],
        },
      ]}
      permissions={{
        create: 'skinServiceItem:create',
        update: 'skinServiceItem:update',
        delete: 'skinServiceItem:delete',
      }}
      renderRowActions={(record) => (
        <Space size="small">
          {record.status === 'ARCHIVED' && (
            <Button
              size="small"
              type="link"
              onClick={() =>
                updateItem(
                  {
                    resource: 'skinServiceItem',
                    id: record.id,
                    meta: { action: 'update' },
                    values: { status: 'ACTIVE' },
                  },
                  { onSuccess: () => message.success('已恢复为可推荐') },
                )
              }
            >
              恢复
            </Button>
          )}
          {record.status === 'ACTIVE' && (
            <Button
              size="small"
              type="link"
              onClick={() =>
                updateItem(
                  {
                    resource: 'skinServiceItem',
                    id: record.id,
                    meta: { action: 'update' },
                    values: { status: 'ARCHIVED' },
                  },
                  { onSuccess: () => message.success('已归档，不再进推荐池') },
                )
              }
            >
              归档
            </Button>
          )}
        </Space>
      )}
    />
  );
}
