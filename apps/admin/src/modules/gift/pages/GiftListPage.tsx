import { Space, Button, message } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { GiftForm } from '../components/GiftForm';
import { GiftStatusTag } from '../components/GiftStatusTag';
import { useUpdate } from '@refinedev/core';

interface GiftRecord {
  id: string;
  name: string;
  coverImage?: string;
  pointsPrice: number;
  cashPriceFen?: number;
  stock: number;
  category?: string;
  status: string;
  sort: number;
  [key: string]: unknown;
}

const columns: ColumnType<GiftRecord>[] = [
  {
    title: '礼品名称',
    dataIndex: 'name',
    key: 'name',
    width: 200,
  },
  {
    title: '兑换积分',
    dataIndex: 'pointsPrice',
    key: 'pointsPrice',
    width: 110,
    render: (val: number, record: GiftRecord) =>
      record.cashPriceFen && record.cashPriceFen > 0
        ? `${val} 分 + ¥${(record.cashPriceFen / 100).toFixed(2)}`
        : `${val} 分`,
  },
  {
    title: '库存',
    dataIndex: 'stock',
    key: 'stock',
    width: 80,
    render: (val: number) => (val === 0 ? <span style={{ color: '#faad14' }}>售罄</span> : val),
  },
  {
    title: '分类',
    dataIndex: 'category',
    key: 'category',
    width: 100,
    render: (val: string) => val || '-',
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 80,
    render: (val: string) => <GiftStatusTag status={val} />,
  },
  { title: '排序', dataIndex: 'sort', key: 'sort', width: 60 },
];

export function GiftListPage() {
  const { mutate: updateGift } = useUpdate();

  return (
    <StandardListPage<GiftRecord>
      resource="points.gift"
      title="礼品管理"
      columns={columns}
      formComponent={GiftForm}
      formWidth={720}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索礼品名称' }]}
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          options: [
            { value: 'DRAFT', label: '草稿' },
            { value: 'ACTIVE', label: '上架' },
            { value: 'OFFLINE', label: '已下架' },
          ],
        },
      ]}
      permissions={{
        create: 'gift:create',
        update: 'gift:update',
        delete: 'gift:delete',
      }}
      renderRowActions={(record) => (
        <Space size="small">
          {record.status === 'DRAFT' && (
            <Button
              size="small"
              type="link"
              onClick={() =>
                updateGift(
                  {
                    resource: 'points.gift',
                    id: record.id,
                    meta: { action: 'update' },
                    values: { status: 'ACTIVE' },
                  },
                  { onSuccess: () => message.success('礼品已上架') },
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
                updateGift(
                  {
                    resource: 'points.gift',
                    id: record.id,
                    meta: { action: 'update' },
                    values: { status: 'OFFLINE' },
                  },
                  { onSuccess: () => message.success('礼品已下架') },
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
