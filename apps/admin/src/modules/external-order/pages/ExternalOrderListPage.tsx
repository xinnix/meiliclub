import { useState } from 'react';
import { App as AntApp, Button, Tag, Typography, Upload } from 'antd';
import { ImportOutlined } from '@ant-design/icons';
import type { ColumnType } from 'antd/es/table';
import type { ExternalOrderImportReport } from '@meiliclub/shared';
import { useInvalidate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { ExternalOrderStatusTag } from '../components/ExternalOrderStatusTag';
import { ImportResultModal } from '../components/ImportResultModal';

interface ExternalOrderRecord {
  id: string;
  platform: string;
  externalOrderNo: string;
  parentExternalOrderNo: string;
  status: string;
  buyerPhone?: string | null;
  phoneMasked: boolean;
  skuName?: string | null;
  skuCode?: string | null;
  quantity: number;
  paidAmountFen: number;
  pointsAwarded: number;
  orderedAt?: string | null;
  redeemedAt?: string | null;
  redeemMethod?: string | null;
  importBatchNo?: string | null;
  redeemedByUser: { id: string; username?: string | null; nickname?: string | null } | null;
  [key: string]: unknown;
}

const fmtTime = (v?: string | null) => (v ? new Date(v).toLocaleString() : '-');
const fmtFen = (v: number) => `¥${(v / 100).toFixed(2)}`;

const columns: ColumnType<ExternalOrderRecord>[] = [
  {
    title: '父订单号',
    dataIndex: 'parentExternalOrderNo',
    key: 'parentOrder',
    width: 200,
    render: (v: string) => (
      <Typography.Text copyable={{ text: v }} style={{ fontSize: 12 }}>
        {v}
      </Typography.Text>
    ),
  },
  {
    title: '行单号',
    dataIndex: 'externalOrderNo',
    key: 'orderNo',
    width: 200,
    ellipsis: true,
    render: (v: string) => <code style={{ fontSize: 12 }}>{v}</code>,
  },
  {
    title: '平台',
    dataIndex: 'platform',
    key: 'platform',
    width: 80,
    render: (v: string) => (v === 'DOUYIN' ? <Tag color="magenta">抖音</Tag> : <Tag>{v}</Tag>),
  },
  { title: '商品', dataIndex: 'skuName', key: 'sku', width: 180, ellipsis: true },
  {
    title: '实付金额',
    dataIndex: 'paidAmountFen',
    key: 'amount',
    width: 100,
    render: (v: number) => fmtFen(v),
  },
  {
    title: '手机号',
    dataIndex: 'buyerPhone',
    key: 'phone',
    width: 130,
    render: (v: string | null, r) =>
      v ? (
        <>
          {v} {r.phoneMasked && <Tag style={{ marginLeft: 4 }}>脱敏</Tag>}
        </>
      ) : (
        '-'
      ),
  },
  {
    title: '核销状态',
    dataIndex: 'status',
    key: 'status',
    width: 100,
    render: (v: string) => <ExternalOrderStatusTag status={v} />,
  },
  {
    title: '积分',
    dataIndex: 'pointsAwarded',
    key: 'points',
    width: 80,
    render: (v: number) => (v > 0 ? `+${v}` : '-'),
  },
  {
    title: '核销人',
    key: 'redeemedBy',
    width: 110,
    render: (_v, r) => r.redeemedByUser?.nickname || r.redeemedByUser?.username || '-',
  },
  { title: '核销时间', dataIndex: 'redeemedAt', key: 'redeemedAt', width: 150, render: fmtTime },
  { title: '下单时间', dataIndex: 'orderedAt', key: 'orderedAt', width: 150, render: fmtTime },
  { title: '导入批次', dataIndex: 'importBatchNo', key: 'batch', width: 150, ellipsis: true },
];

export function ExternalOrderListPage() {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [uploading, setUploading] = useState(false);
  const [report, setReport] = useState<ExternalOrderImportReport | null>(null);

  async function handleImport(file: File) {
    if (uploading) return false;
    setUploading(true);
    try {
      const accessToken = localStorage.getItem('accessToken');
      if (!accessToken) throw new Error('登录已失效，请重新登录');

      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/external-orders/import', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        body: formData,
      });
      const json = await res.json();
      if (!res.ok || !json?.data) {
        throw new Error(json?.message || `导入失败: HTTP ${res.status}`);
      }
      setReport(json.data as ExternalOrderImportReport);
      invalidate({ resource: 'externalOrder', invalidates: ['list'] });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '导入失败');
    } finally {
      setUploading(false);
    }
    return false; // 阻止 antd Upload 自动上传
  }

  return (
    <>
      <StandardListPage<ExternalOrderRecord>
        resource="externalOrder"
        title="公域订单"
        hideCreateButton
        columns={columns}
        meta={{ method: 'getMany' }}
        filterFields={[
          {
            field: 'status',
            type: 'select',
            placeholder: '核销状态',
            options: [
              { value: 'PENDING', label: '未核销' },
              { value: 'REDEEMED', label: '已核销' },
            ],
          },
          {
            field: 'platform',
            type: 'select',
            placeholder: '平台',
            options: [{ value: 'DOUYIN', label: '抖音' }],
          },
        ]}
        searchFields={[{ field: 'search', placeholder: '搜索订单号/手机号/商品' }]}
        specialActions={
          <PermissionGuard permission="externalOrder:import">
            <Upload
              accept=".xlsx"
              maxCount={1}
              showUploadList={false}
              beforeUpload={(file) => {
                void handleImport(file as File);
                return false;
              }}
            >
              <Button type="primary" icon={<ImportOutlined />} loading={uploading}>
                导入抖店订单
              </Button>
            </Upload>
          </PermissionGuard>
        }
      />
      <ImportResultModal open={Boolean(report)} report={report} onClose={() => setReport(null)} />
    </>
  );
}
