import { useState } from 'react';
import { Button, Drawer } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { SourceOriginBadge } from '../../../shared/components';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { ActiveTag, DictDescriptions, fmtDateTime } from '../components/dictView';

interface DealerRecord {
  id: string;
  externalId: number;
  dealerCode: string | null;
  name: string;
  level: string;
  parentExternalId: number | null;
  phone: string | null;
  contact: string | null;
  province: string | null;
  city: string | null;
  district: string | null;
  isActive: boolean;
  sourceUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

const columns: ColumnType<DealerRecord>[] = [
  { title: '外部 ID', dataIndex: 'externalId', key: 'externalId', width: 90 },
  {
    title: '经销商编号',
    dataIndex: 'dealerCode',
    key: 'dealerCode',
    width: 120,
    render: (v) => v ?? '-',
  },
  { title: '名称', dataIndex: 'name', key: 'name', ellipsis: true },
  { title: '层级', dataIndex: 'level', key: 'level', width: 90 },
  {
    title: '所在地区',
    key: 'region',
    width: 180,
    ellipsis: true,
    render: (_, r) => [r.province, r.city, r.district].filter(Boolean).join(' / ') || '-',
  },
  {
    title: '上级 ID',
    dataIndex: 'parentExternalId',
    key: 'parentExternalId',
    width: 90,
    render: (v) => v ?? '-',
  },
  { title: '电话', dataIndex: 'phone', key: 'phone', width: 130, render: (v) => v ?? '-' },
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

/** 一物一码经销商字典（中台同步缓存，只读） */
export const ItemcodeDealerListPage = () => {
  const [detail, setDetail] = useState<DealerRecord | null>(null);
  return (
    <>
      <StandardListPage<DealerRecord>
        resource="itemcode"
        title="经销商字典"
        headerBadge={<SourceOriginBadge source="itemcode" />}
        columns={columns}
        hideCreateButton
        meta={{ method: 'dealers' }}
        searchFields={[{ field: 'name', placeholder: '按名称搜索' }]}
        renderRowActions={(record) => (
          <Button type="link" size="small" onClick={() => setDetail(record)}>
            详情
          </Button>
        )}
      />
      <Drawer
        title="经销商详情"
        width={560}
        open={!!detail}
        onClose={() => setDetail(null)}
        destroyOnClose
      >
        {detail && (
          <DictDescriptions
            items={[
              { label: '外部 ID', value: detail.externalId },
              { label: '经销商编号', value: detail.dealerCode },
              { label: '名称', value: detail.name },
              { label: '层级', value: detail.level },
              { label: '上级外部 ID', value: detail.parentExternalId },
              { label: '电话', value: detail.phone },
              { label: '联系人', value: detail.contact },
              {
                label: '省 / 市 / 区',
                value: [detail.province, detail.city, detail.district].filter(Boolean).join(' / '),
              },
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
