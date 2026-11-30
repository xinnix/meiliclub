import { useState } from 'react';
import { Button, Drawer } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { DictDescriptions, fmtDateTime } from '../components/dictView';

interface StoreRecord {
  id: string;
  externalId: number | null;
  name: string;
  code: string | null;
  address: string | null;
  phone: string | null;
  status: string;
  latitude: number | null;
  longitude: number | null;
  dealer?: { name: string } | null;
  sourceUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

const columns: ColumnType<StoreRecord>[] = [
  { title: '外部 ID', dataIndex: 'externalId', key: 'externalId', width: 90 },
  { title: '门店名称', dataIndex: 'name', key: 'name', ellipsis: true },
  { title: '门店编码', dataIndex: 'code', key: 'code', width: 120, render: (v) => v ?? '-' },
  {
    title: '所属经销商',
    key: 'dealer',
    width: 160,
    ellipsis: true,
    render: (_, r) => r.dealer?.name ?? '-',
  },
  { title: '地址', dataIndex: 'address', key: 'address', ellipsis: true, render: (v) => v ?? '-' },
  { title: '电话', dataIndex: 'phone', key: 'phone', width: 130, render: (v) => v ?? '-' },
  {
    title: '坐标',
    key: 'coord',
    width: 140,
    render: (_, r) =>
      r.latitude != null && r.longitude != null
        ? `${r.latitude.toFixed(4)}, ${r.longitude.toFixed(4)}`
        : '-',
  },
  {
    title: '源端更新时间',
    dataIndex: 'sourceUpdatedAt',
    key: 'sourceUpdatedAt',
    width: 160,
    render: fmtDateTime,
  },
];

/** 一物一码同步门店（Store 缓存行，只读；本地人工门店在「门店管理」页维护） */
export const ItemcodeStoreListPage = () => {
  const [detail, setDetail] = useState<StoreRecord | null>(null);
  return (
    <>
      <StandardListPage<StoreRecord>
        resource="itemcode"
        title="同步门店"
        columns={columns}
        hideCreateButton
        meta={{ method: 'stores' }}
        searchFields={[{ field: 'name', placeholder: '按门店名称搜索' }]}
        renderRowActions={(record) => (
          <Button type="link" size="small" onClick={() => setDetail(record)}>
            详情
          </Button>
        )}
      />
      <Drawer
        title="同步门店详情"
        width={560}
        open={!!detail}
        onClose={() => setDetail(null)}
        destroyOnClose
      >
        {detail && (
          <DictDescriptions
            items={[
              { label: '外部 ID', value: detail.externalId },
              { label: '门店名称', value: detail.name },
              { label: '门店编码', value: detail.code },
              { label: '所属经销商', value: detail.dealer?.name },
              { label: '地址', value: detail.address },
              { label: '电话', value: detail.phone },
              { label: '纬度', value: detail.latitude },
              { label: '经度', value: detail.longitude },
              { label: '状态', value: detail.status },
              { label: '源端更新时间', value: fmtDateTime(detail.sourceUpdatedAt) },
              { label: '本地同步时间', value: fmtDateTime(detail.updatedAt) },
            ]}
          />
        )}
      </Drawer>
    </>
  );
};
