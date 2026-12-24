import { useState } from 'react';
import { Button, Drawer } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { SourceOriginBadge } from '../../../shared/components';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { ActiveTag, DictDescriptions, fmtDateTime } from '../components/dictView';

interface ExpertRecord {
  id: string;
  externalId: number;
  salerCode: string | null;
  name: string;
  phone: string | null;
  storeId: string | null;
  storeExternalId: number | null;
  storeName: string | null;
  status: string | null;
  isActive: boolean;
  store?: { name: string } | null;
  sourceUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

const columns: ColumnType<ExpertRecord>[] = [
  { title: '外部 ID', dataIndex: 'externalId', key: 'externalId', width: 90 },
  {
    title: '美容师编号',
    dataIndex: 'salerCode',
    key: 'salerCode',
    width: 120,
    render: (v) => v ?? '-',
  },
  { title: '姓名', dataIndex: 'name', key: 'name', ellipsis: true },
  { title: '手机号', dataIndex: 'phone', key: 'phone', width: 130, render: (v) => v ?? '-' },
  {
    title: '归属门店',
    key: 'store',
    width: 160,
    ellipsis: true,
    render: (_, r) => r.store?.name ?? r.storeName ?? '-',
  },
  {
    title: '状态',
    dataIndex: 'isActive',
    key: 'isActive',
    width: 80,
    render: (v: boolean) => <ActiveTag active={v} />,
  },
  {
    title: '源端更新时间',
    dataIndex: 'sourceUpdatedAt',
    key: 'sourceUpdatedAt',
    width: 160,
    render: fmtDateTime,
  },
];

/** 一物一码美容师字典（中台同步缓存，只读；与企微成员配对是后续 A-P3 的事） */
export const ItemcodeExpertListPage = () => {
  const [detail, setDetail] = useState<ExpertRecord | null>(null);
  return (
    <>
      <StandardListPage<ExpertRecord>
        resource="itemcode"
        title="美容师字典"
        headerBadge={<SourceOriginBadge source="itemcode" />}
        columns={columns}
        hideCreateButton
        meta={{ method: 'experts' }}
        searchFields={[
          { field: 'name', placeholder: '按姓名搜索' },
          { field: 'phone', placeholder: '按手机号搜索', width: 180 },
        ]}
        renderRowActions={(record) => (
          <Button type="link" size="small" onClick={() => setDetail(record)}>
            详情
          </Button>
        )}
      />
      <Drawer
        title="美容师详情"
        width={560}
        open={!!detail}
        onClose={() => setDetail(null)}
        destroyOnClose
      >
        {detail && (
          <DictDescriptions
            items={[
              { label: '外部 ID', value: detail.externalId },
              { label: '美容师编号', value: detail.salerCode },
              { label: '姓名', value: detail.name },
              { label: '手机号', value: detail.phone },
              { label: '归属门店', value: detail.store?.name ?? detail.storeName },
              { label: '门店外部 ID', value: detail.storeExternalId },
              { label: '源端状态', value: detail.status },
              {
                label: '状态',
                value: <ActiveTag active={detail.isActive} />,
              },
              { label: '源端更新时间', value: fmtDateTime(detail.sourceUpdatedAt) },
              { label: '本地同步时间', value: fmtDateTime(detail.updatedAt) },
            ]}
          />
        )}
      </Drawer>
    </>
  );
};
