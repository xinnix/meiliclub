import { useState } from 'react';
import { Button, Drawer, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { ActiveTag, DictDescriptions, fmtDateTime } from '../components/dictView';

interface ProductRecord {
  id: string;
  externalId: number;
  catNumber: string | null;
  productno: string | null;
  name: string;
  brandId: number | null;
  brandName: string | null;
  status: string | null;
  buyPoint: number | null;
  salePoint: number | null;
  isEcommerce: boolean;
  mainImage: string | null;
  isActive: boolean;
  sourceUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

const columns: ColumnType<ProductRecord>[] = [
  { title: '外部 ID', dataIndex: 'externalId', key: 'externalId', width: 90 },
  { title: '货号', dataIndex: 'catNumber', key: 'catNumber', width: 130, render: (v) => v ?? '-' },
  { title: '产品名称', dataIndex: 'name', key: 'name', ellipsis: true },
  { title: '品牌', dataIndex: 'brandName', key: 'brandName', width: 120, render: (v) => v ?? '-' },
  { title: '购买积分', dataIndex: 'buyPoint', key: 'buyPoint', width: 90, render: (v) => v ?? '-' },
  {
    title: '销售积分',
    dataIndex: 'salePoint',
    key: 'salePoint',
    width: 90,
    render: (v) => v ?? '-',
  },
  {
    title: '电商',
    dataIndex: 'isEcommerce',
    key: 'isEcommerce',
    width: 80,
    render: (v: boolean) => (v ? <Tag color="processing">电商</Tag> : '-'),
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

/** 一物一码产品字典（中台同步缓存，只读；券规则按货号配键） */
export const ItemcodeProductListPage = () => {
  const [detail, setDetail] = useState<ProductRecord | null>(null);
  return (
    <>
      <StandardListPage<ProductRecord>
        resource="itemcode"
        title="产品字典"
        columns={columns}
        hideCreateButton
        meta={{ method: 'products' }}
        searchFields={[
          { field: 'name', placeholder: '按名称搜索' },
          { field: 'catNumber', placeholder: '按货号搜索', width: 180 },
        ]}
        renderRowActions={(record) => (
          <Button type="link" size="small" onClick={() => setDetail(record)}>
            详情
          </Button>
        )}
      />
      <Drawer
        title="产品详情"
        width={560}
        open={!!detail}
        onClose={() => setDetail(null)}
        destroyOnClose
      >
        {detail && (
          <DictDescriptions
            items={[
              { label: '外部 ID', value: detail.externalId },
              { label: '货号', value: detail.catNumber },
              { label: '产品名称', value: detail.name },
              { label: '产品关联号', value: detail.productno },
              { label: '品牌', value: detail.brandName },
              { label: '品牌 ID', value: detail.brandId },
              { label: '购买积分', value: detail.buyPoint },
              { label: '销售积分', value: detail.salePoint },
              { label: '电商产品', value: detail.isEcommerce ? '是' : '否' },
              { label: '源端状态', value: detail.status },
              {
                label: '状态',
                value: <ActiveTag active={detail.isActive} />,
              },
              { label: '主图', value: detail.mainImage },
              { label: '源端更新时间', value: fmtDateTime(detail.sourceUpdatedAt) },
              { label: '本地同步时间', value: fmtDateTime(detail.updatedAt) },
            ]}
          />
        )}
      </Drawer>
    </>
  );
};
