import { Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { StoreForm } from '../components/StoreForm';

interface StoreRecord {
  id: string;
  name: string;
  code?: string;
  address?: string;
  phone?: string;
  province?: string | null;
  city?: string | null;
  district?: string | null;
  status: string;
  sort: number;
  remark?: string;
  latitude?: number | null;
  longitude?: number | null;
  liveCode?: { id: string; name: string; status: string } | null;
  [key: string]: unknown;
}

const columns: ColumnType<StoreRecord>[] = [
  {
    title: '门店名称',
    dataIndex: 'name',
    key: 'name',
    width: 200,
  },
  {
    title: '编码',
    dataIndex: 'code',
    key: 'code',
    width: 120,
    render: (val: string) => val || '-',
  },
  {
    title: '地区',
    key: 'region',
    width: 170,
    render: (_, record) =>
      [record.province, record.city, record.district].filter(Boolean).join(' / ') || '-',
  },
  {
    title: '地址',
    dataIndex: 'address',
    key: 'address',
    render: (val: string) => val || '-',
  },
  {
    title: '电话',
    dataIndex: 'phone',
    key: 'phone',
    width: 140,
    render: (val: string) => val || '-',
  },
  {
    title: '坐标',
    key: 'coords',
    width: 110,
    render: (_, record) =>
      record.latitude != null && record.longitude != null ? (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {record.latitude.toFixed(4)}, {record.longitude.toFixed(4)}
        </Typography.Text>
      ) : (
        <Tag>缺坐标</Tag>
      ),
  },
  {
    title: '绑定活码',
    dataIndex: 'liveCode',
    key: 'liveCode',
    width: 130,
    ellipsis: true,
    render: (val: StoreRecord['liveCode']) =>
      val ? <Tag color="purple">{val.name}</Tag> : <Tag>未绑定</Tag>,
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 90,
    render: (val: string) =>
      val === 'ACTIVE' ? <Tag color="green">营业中</Tag> : <Tag color="default">已停业</Tag>,
  },
  { title: '排序', dataIndex: 'sort', key: 'sort', width: 70 },
];

export function StoreListPage() {
  return (
    <StandardListPage<StoreRecord>
      resource="store"
      title="门店管理"
      columns={columns}
      formComponent={StoreForm}
      formWidth={640}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索门店名称' }]}
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          options: [
            { value: 'ACTIVE', label: '营业中' },
            { value: 'INACTIVE', label: '已停业' },
          ],
        },
      ]}
      permissions={{
        create: 'store:create',
        update: 'store:update',
        delete: 'store:delete',
      }}
    />
  );
}
