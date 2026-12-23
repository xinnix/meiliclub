import { useState } from 'react';
import { App as AntApp, Button, Modal, Popconfirm, Space, Spin, Tag, Typography } from 'antd';
import { DownloadOutlined, QrcodeOutlined, ThunderboltOutlined } from '@ant-design/icons';
import type { ColumnType } from 'antd/es/table';
import { useInvalidate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { AreaCodeForm } from './components/AreaCodeForm';

interface AreaCodeRecord {
  id: string;
  name: string;
  code: string;
  status: 'ACTIVE' | 'DISABLED';
  kind?: 'STORE' | 'REGION' | 'LEGACY_GLOBAL';
  storeName?: string | null;
  storeCount?: number;
  memberStoreCodes?: Array<{ id: string; storeName?: string | null; name?: string | null }>;
  scanCount?: number;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

interface QrModalState {
  open: boolean;
  name?: string;
  kind?: AreaCodeRecord['kind'];
  dataUrl?: string;
  landingUrl?: string;
  loading?: boolean;
  error?: string;
}

const STATUS_OPTIONS = [
  { label: '启用', value: 'ACTIVE' },
  { label: '停用', value: 'DISABLED' },
];

const KIND_OPTIONS = [
  { label: '区域码', value: 'REGION' },
  { label: '门店码', value: 'STORE' },
  { label: '历史全局码', value: 'LEGACY_GLOBAL' },
];

const KIND_META: Record<NonNullable<AreaCodeRecord['kind']>, { label: string; color: string }> = {
  REGION: { label: '区域码', color: 'blue' },
  STORE: { label: '门店码', color: 'purple' },
  LEGACY_GLOBAL: { label: '历史全局码', color: 'default' },
};

export function AreaCodeListPage() {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [qrModal, setQrModal] = useState<QrModalState>({ open: false });

  async function handleShowQr(record: AreaCodeRecord) {
    setQrModal({ open: true, name: record.name, kind: record.kind, loading: true });
    try {
      const res = await getTrpcClient().areaCode.getQr.mutate({ code: record.code });
      setQrModal({ open: true, name: record.name, kind: record.kind, ...res });
    } catch (err) {
      setQrModal({
        open: true,
        name: record.name,
        kind: record.kind,
        error: err instanceof Error ? err.message : '二维码生成失败',
      });
    }
  }

  async function handleSetStatus(record: AreaCodeRecord, status: 'ACTIVE' | 'DISABLED') {
    try {
      const trpcClient = getTrpcClient();
      await trpcClient.areaCode.setStatus.mutate({ id: record.id, status });
      message.success(status === 'DISABLED' ? '已停用，扫码将提示二维码失效' : '已启用');
      invalidate({ resource: 'areaCode', invalidates: ['list'] });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '操作失败');
    }
  }

  const [batching, setBatching] = useState(false);

  async function handleBatchCreate() {
    setBatching(true);
    try {
      const res = await getTrpcClient().areaCode.batchCreateForStores.mutate({});
      message.success(`批量完成：新生成 ${res.created} 张，已有跳过 ${res.skippedExisting} 张`);
      invalidate({ resource: 'areaCode', invalidates: ['list'] });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '批量生成失败');
    } finally {
      setBatching(false);
    }
  }

  const columns: ColumnType<AreaCodeRecord>[] = [
    { title: '名称', dataIndex: 'name', key: 'name', width: 180, ellipsis: true },
    {
      title: '类型',
      dataIndex: 'kind',
      key: 'kind',
      width: 110,
      render: (kind: AreaCodeRecord['kind']) => {
        const meta = KIND_META[kind ?? 'LEGACY_GLOBAL'];
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '区域码 / 门店码',
      dataIndex: 'code',
      key: 'code',
      width: 140,
      render: (v: string) => (
        <Typography.Text code copyable={{ tooltips: ['复制', '已复制'] }}>
          {v}
        </Typography.Text>
      ),
    },
    {
      title: '绑定门店 / 所含门店码',
      key: 'stores',
      width: 220,
      ellipsis: true,
      render: (_, record) => {
        if (record.kind === 'STORE') {
          return record.storeName ? (
            <Tag color="purple">{record.storeName}</Tag>
          ) : (
            <Tag color="default">未绑定门店</Tag>
          );
        }
        if (record.kind === 'REGION') {
          const names = (record.memberStoreCodes ?? [])
            .map((m) => m.storeName ?? m.name)
            .filter(Boolean)
            .slice(0, 3)
            .join('、');
          return (
            <span title={names}>
              <Tag color="blue">{record.storeCount ?? 0} 个门店码</Tag>
              {names && <span style={{ color: '#8a8a92', fontSize: 12 }}>{names}</span>}
            </span>
          );
        }
        return <Tag color="default">未配置门店码</Tag>;
      },
    },
    {
      title: '扫码量',
      dataIndex: 'scanCount',
      key: 'scanCount',
      width: 90,
      render: (v: number | undefined) => v ?? '-',
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 80,
      render: (s: AreaCodeRecord['status']) =>
        s === 'ACTIVE' ? <Tag color="success">启用</Tag> : <Tag color="default">停用</Tag>,
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 150,
      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
    },
  ];

  return (
    <>
      <StandardListPage<AreaCodeRecord>
        resource="areaCode"
        title="区域码"
        columns={columns}
        formComponent={AreaCodeForm}
        formWidth={520}
        showDefaultRowActions
        searchFields={[{ field: 'search', placeholder: '搜索名称 / 区域码' }]}
        filterFields={[
          { field: 'kind', type: 'select', options: KIND_OPTIONS, placeholder: '类型' },
          { field: 'status', type: 'select', options: STATUS_OPTIONS, placeholder: '状态' },
        ]}
        permissions={{
          create: 'areacode:create',
          update: 'areacode:update',
          delete: 'areacode:delete',
        }}
        renderHeader={() => (
          <Popconfirm
            title="为所有绑定活码的营业门店批量生成门店码？"
            description="一店一张（扫码直达本店），已生成的自动跳过；先生成门店码，才能被区域码勾选。"
            okButtonProps={{ loading: batching }}
            onConfirm={() => void handleBatchCreate()}
          >
            <Button type="primary" ghost icon={<ThunderboltOutlined />} loading={batching}>
              批量生成门店码
            </Button>
          </Popconfirm>
        )}
        renderRowActions={(record) => (
          <Space size={8}>
            <a onClick={() => handleShowQr(record)}>
              <QrcodeOutlined /> 二维码
            </a>
            {record.status === 'ACTIVE' ? (
              <Popconfirm
                title="停用后扫码将提示二维码失效，确定停用？"
                okButtonProps={{ danger: true }}
                onConfirm={() => handleSetStatus(record, 'DISABLED')}
              >
                <a type="danger" style={{ color: '#cf1322' }}>
                  停用
                </a>
              </Popconfirm>
            ) : (
              <Popconfirm
                title="确定启用该区域码？"
                onConfirm={() => handleSetStatus(record, 'ACTIVE')}
              >
                <a style={{ color: '#389e0d' }}>启用</a>
              </Popconfirm>
            )}
          </Space>
        )}
      />

      <Modal
        title={`区域码 / 门店码二维码 · ${qrModal.name ?? ''}`}
        open={qrModal.open}
        onCancel={() => setQrModal({ open: false })}
        footer={null}
        width={360}
        centered
      >
        {qrModal.loading ? (
          <div style={{ textAlign: 'center', padding: 32 }}>
            <Spin tip="生成中…" />
          </div>
        ) : qrModal.error ? (
          <Typography.Paragraph type="danger" style={{ textAlign: 'center', padding: 24 }}>
            {qrModal.error}
          </Typography.Paragraph>
        ) : (
          <div style={{ textAlign: 'center' }}>
            <img src={qrModal.dataUrl} alt="区域码二维码" style={{ width: '100%' }} />
            <Typography.Paragraph type="secondary" style={{ marginTop: 12 }} ellipsis>
              落地页：{qrModal.landingUrl}
            </Typography.Paragraph>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
              {qrModal.kind === 'STORE'
                ? '投放于门店物料；客户扫码后直达本店并展示门店企微活码。'
                : qrModal.kind === 'REGION'
                  ? '投放于城市/商圈物料；客户扫码先进入区域落地页，定位推荐或手动选择门店后再展示门店企微活码。'
                  : '历史全局码：客户扫码后按定位在全国已绑定活码门店中就近匹配；建议编辑该码补充门店码成员。'}
            </Typography.Paragraph>
            <a href={qrModal.dataUrl} download={`区域码-${qrModal.name ?? qrModal.landingUrl}.png`}>
              <DownloadOutlined /> 下载二维码
            </a>
          </div>
        )}
      </Modal>
    </>
  );
}
