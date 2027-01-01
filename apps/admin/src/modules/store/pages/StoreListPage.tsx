import { Alert, Button, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { Link, useNavigate } from 'react-router-dom';
import { MasterDataModeBanner, SourceOriginBadge, SourceTag } from '../../../shared/components';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { useMasterDataModes } from '../../../shared/hooks/useMasterDataModes';
import { StoreForm } from '../components/StoreForm';

interface StoreRecord {
  id: string;
  externalId?: number | null;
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
    width: 210,
    render: (name: string, record) => (
      <Link to={`/stores/${record.id}`} style={{ fontWeight: 500 }}>
        {name}
      </Link>
    ),
  },
  {
    title: '档案来源',
    key: 'source',
    width: 150,
    render: (_, record) => (
      <SourceTag
        source={record.externalId != null ? 'mono' : 'local'}
        externalId={record.externalId ?? undefined}
      />
    ),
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
  const navigate = useNavigate();
  const { modes } = useMasterDataModes();
  const storeMono = modes.domains.STORE_DEALER === 'MONO';
  const isSyncedStore = (record: StoreRecord) => record.externalId != null;

  return (
    <div>
      <MasterDataModeBanner domain="STORE_DEALER" />
      <StandardListPage<StoreRecord>
        resource="store"
        title="门店管理"
        headerSubtitle="查看门店基础主档与商城扩展配置，点击门店名称或「详情」进入门店 360 视图"
        headerBadge={<SourceOriginBadge source="itemcode" />}
        columns={columns}
        formComponent={StoreForm}
        formLayoutMode="drawer"
        formWidth={640}
        showDefaultRowActions
        hideEditRow={(record) => storeMono && isSyncedStore(record)}
        hideDeleteRow={(record) => storeMono && isSyncedStore(record)}
        renderRowActions={(record) => (
          <Button
            type="link"
            size="small"
            style={{ paddingInline: 0 }}
            onClick={() => navigate(`/stores/${record.id}`)}
          >
            详情
          </Button>
        )}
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
      <Alert
        type="info"
        showIcon
        style={{ marginTop: 12 }}
        message="门店基础档案说明：标有「一物一码同步」的门店数据由一物一码中台定时同步维护，新增、迁属、停用请在一物一码后台操作；此处仅补充活码绑定、坐标与运营排序。"
      />
    </div>
  );
}
