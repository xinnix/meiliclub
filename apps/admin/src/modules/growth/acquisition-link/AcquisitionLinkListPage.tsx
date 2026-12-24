import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Col,
  Modal,
  Popconfirm,
  QRCode,
  Row,
  Space,
  Statistic,
  Tag,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import {
  CopyOutlined,
  PlusOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { useInvalidate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';
import {
  AcquisitionLinkDrawer,
  type AcquisitionLinkFormRecord,
} from './components/AcquisitionLinkDrawer';
import { AcquisitionCustomersDrawer } from './components/AcquisitionCustomersDrawer';
import { AcquisitionStatisticModal } from './components/AcquisitionStatisticModal';

interface AcquisitionLinkRecord extends AcquisitionLinkFormRecord {
  linkId: string;
  url: string;
  customerChannel: string;
  status: 'ACTIVE' | 'DELETED';
  statusReason?: string | null;
  attributedUrl: string;
  scheme: string;
  rangeUserCount: number;
  rangeDeptCount: number;
  rangeSummary: string;
  skipVerify: boolean;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

interface QuotaState {
  total: number;
  balance: number;
  quotaList: Array<{ expireDate: string; balance: number }>;
}

const STATUS_OPTIONS = [
  { label: '有效', value: 'ACTIVE' },
  { label: '已删除/失效', value: 'DELETED' },
];

const STATUS_REASON_LABEL: Record<string, string> = {
  API_DELETE: '管理端删除',
  LINK_UNAVAILABLE: '企微链接失效',
  DELETE_LINK: '企微侧删除',
  SYNC_MISSING: '企微同步失联',
};

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * 获客链接（企微获客助手加好友链接）管理页：
 * 顶部额度卡 + 链接列表 + 新建/编辑 Drawer + 客户明细 / 统计 / 二维码 / 同步企微。
 */
export function AcquisitionLinkListPage() {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [quota, setQuota] = useState<QuotaState | null>(null);
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [quotaError, setQuotaError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<AcquisitionLinkFormRecord | null>(null);
  const [customersLink, setCustomersLink] = useState<AcquisitionLinkRecord | null>(null);
  const [statLink, setStatLink] = useState<AcquisitionLinkRecord | null>(null);
  const [qrLink, setQrLink] = useState<AcquisitionLinkRecord | null>(null);

  const refreshList = () => invalidate({ resource: 'acquisitionLink', invalidates: ['list'] });

  const loadQuota = useCallback(async () => {
    setQuotaLoading(true);
    setQuotaError(null);
    try {
      const res = (await (getTrpcClient() as LooseValue).acquisitionLink.quota.query(
        {},
      )) as QuotaState;
      setQuota(res);
    } catch (err) {
      setQuota(null);
      setQuotaError(err instanceof Error ? err.message : '加载获客助手额度失败');
    } finally {
      setQuotaLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadQuota();
  }, [loadQuota]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = (await (getTrpcClient() as LooseValue).acquisitionLink.syncList.mutate({})) as {
        remoteCount: number;
        updated: number;
        failed: number;
        markedDeleted: number;
        untrackedRemote: number;
      };
      message.success(
        `同步完成：企微 ${res.remoteCount} 条，更新 ${res.updated} 条，标记删除 ${res.markedDeleted} 条` +
          (res.failed ? `，失败 ${res.failed} 条` : '') +
          (res.untrackedRemote ? `，未跟踪远端 ${res.untrackedRemote} 条` : ''),
      );
      refreshList();
      void loadQuota();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '同步失败');
    } finally {
      setSyncing(false);
    }
  };

  const handleDelete = async (record: AcquisitionLinkRecord) => {
    try {
      await (getTrpcClient() as LooseValue).acquisitionLink.delete.mutate({ id: record.id });
      message.success('已删除（链接已不可用；已添加的好友不受影响）');
      refreshList();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除失败');
    }
  };

  const handleCopy = async (text: string, label: string) => {
    const ok = await copyText(text);
    if (ok) message.success(`已复制${label}`);
    else message.error('复制失败，请手动复制');
  };

  const columns: ColumnType<AcquisitionLinkRecord>[] = [
    {
      title: '活动 / 链接名',
      key: 'name',
      width: 200,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Typography.Text strong>{r.campaignName || r.linkName}</Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {r.linkName}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: '归因短码',
      dataIndex: 'customerChannel',
      key: 'customerChannel',
      width: 130,
      render: (v: string) => <Typography.Text code>{v}</Typography.Text>,
    },
    {
      title: '链接',
      key: 'links',
      width: 220,
      render: (_, r) => (
        <Space size={4} wrap>
          <Button
            size="small"
            icon={<CopyOutlined />}
            onClick={() => handleCopy(r.url, '原始链接')}
          >
            原始
          </Button>
          <Button
            size="small"
            icon={<CopyOutlined />}
            onClick={() => handleCopy(r.attributedUrl, '归因链接')}
          >
            归因
          </Button>
          <Button
            size="small"
            icon={<CopyOutlined />}
            onClick={() => handleCopy(r.scheme, '微信 scheme')}
          >
            小程序/微信 scheme
          </Button>
        </Space>
      ),
    },
    {
      title: '接待范围',
      key: 'range',
      width: 160,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <span>{`成员 ${r.rangeUserCount} 人 + 部门 ${r.rangeDeptCount} 个`}</span>
          {r.priorityType ? (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              priority_type={r.priorityType}
            </Typography.Text>
          ) : null}
        </Space>
      ),
    },
    {
      title: '免验证',
      dataIndex: 'skipVerify',
      key: 'skipVerify',
      width: 80,
      render: (v: boolean) => (v ? <Tag color="success">开启</Tag> : <Tag>关闭</Tag>),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 130,
      render: (v: AcquisitionLinkRecord['status'], r) =>
        v === 'ACTIVE' ? (
          <Tag color="success">有效</Tag>
        ) : (
          <Space direction="vertical" size={0}>
            <Tag>已删除/失效</Tag>
            {r.statusReason ? (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {STATUS_REASON_LABEL[r.statusReason] ?? r.statusReason}
              </Typography.Text>
            ) : null}
          </Space>
        ),
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 160,
      render: (v?: string) => (v ? new Date(v).toLocaleString('zh-CN') : '-'),
    },
  ];

  const lowBalance = quota != null && quota.balance < 20;

  return (
    <div>
      <Card
        variant="borderless"
        style={{ marginBottom: 16, boxShadow: '0 1px 2px rgba(26, 22, 40, 0.04)' }}
        title="获客助手额度"
        extra={
          <Button icon={<ReloadOutlined />} loading={quotaLoading} onClick={() => void loadQuota()}>
            刷新额度
          </Button>
        }
      >
        {quotaError ? (
          <Alert type="warning" showIcon message={quotaError} />
        ) : (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            {quota && quota.balance === 0 ? (
              <Alert
                type="error"
                showIcon
                message="获客助手额度已用尽：获客链接将无法继续添加客户，请尽快在企微充值"
              />
            ) : lowBalance ? (
              <Alert
                type="warning"
                showIcon
                message={`获客助手剩余额度不足 20 次（当前 ${quota?.balance ?? 0} 次），请及时充值`}
              />
            ) : null}
            <Row gutter={16}>
              <Col span={8}>
                <Statistic
                  title="剩余额度"
                  loading={quotaLoading}
                  value={quota?.balance ?? 0}
                  suffix="次"
                  valueStyle={{ color: lowBalance ? '#cf1322' : undefined }}
                />
              </Col>
              <Col span={8}>
                <Statistic
                  title="历史累计使用"
                  loading={quotaLoading}
                  value={quota?.total ?? 0}
                  suffix="次"
                />
              </Col>
              <Col span={8}>
                <div style={{ fontSize: 14, color: 'rgba(0,0,0,0.45)', marginBottom: 4 }}>
                  即将过期明细
                </div>
                {quota?.quotaList?.length ? (
                  <Space wrap>
                    {quota.quotaList.map((q, idx) => (
                      <Tag key={`${q.expireDate}-${idx}`} color="orange">
                        {q.expireDate || '未知日期'} · {q.balance} 次
                      </Tag>
                    ))}
                  </Space>
                ) : (
                  <Typography.Text type="secondary">暂无</Typography.Text>
                )}
              </Col>
            </Row>
          </Space>
        )}
      </Card>

      <StandardListPage<AcquisitionLinkRecord>
        resource="acquisitionLink"
        title="获客链接"
        headerSubtitle="企微「获客助手」加好友链接：按活动/渠道投放，客户点链接加好友自动归因"
        columns={columns}
        hideCreateButton
        searchFields={[{ field: 'search', placeholder: '搜索活动名 / 链接名 / 归因短码' }]}
        filterFields={[
          { field: 'status', type: 'select', options: STATUS_OPTIONS, placeholder: '状态' },
        ]}
        permissions={{
          create: 'acquisitionlink:create',
          update: 'acquisitionlink:update',
          delete: 'acquisitionlink:delete',
        }}
        specialActions={
          <Space>
            <PermissionGuard permission="acquisitionlink:update">
              <Button icon={<SyncOutlined spin={syncing} />} loading={syncing} onClick={handleSync}>
                从企微同步
              </Button>
            </PermissionGuard>
            <PermissionGuard permission="acquisitionlink:create">
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => {
                  setEditing(null);
                  setDrawerOpen(true);
                }}
              >
                新建获客链接
              </Button>
            </PermissionGuard>
          </Space>
        }
        renderRowActions={(record) => (
          <Space size={8} wrap>
            <a onClick={() => setCustomersLink(record)}>客户明细</a>
            <a onClick={() => setStatLink(record)}>统计</a>
            <a onClick={() => setQrLink(record)}>
              <QrcodeOutlined /> 二维码
            </a>
            {record.status === 'ACTIVE' ? (
              <>
                <PermissionGuard permission="acquisitionlink:update">
                  <a
                    onClick={() => {
                      setEditing(record);
                      setDrawerOpen(true);
                    }}
                  >
                    编辑
                  </a>
                </PermissionGuard>
                <PermissionGuard permission="acquisitionlink:delete">
                  <Popconfirm
                    title="删除获客链接？"
                    description="删除后链接不可再用（已添加的好友不受影响）；API 删除不会触发企微 delete_link 回调。"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => handleDelete(record)}
                  >
                    <a style={{ color: '#cf1322' }}>删除</a>
                  </Popconfirm>
                </PermissionGuard>
              </>
            ) : null}
          </Space>
        )}
      />

      <AcquisitionLinkDrawer
        open={drawerOpen}
        record={editing}
        onClose={() => setDrawerOpen(false)}
        onSaved={refreshList}
      />

      <AcquisitionCustomersDrawer
        open={!!customersLink}
        link={customersLink}
        onClose={() => setCustomersLink(null)}
      />

      <AcquisitionStatisticModal
        open={!!statLink}
        link={statLink}
        onClose={() => setStatLink(null)}
      />

      <Modal
        title={`获客链接二维码 · ${qrLink?.campaignName || qrLink?.linkName || ''}`}
        open={!!qrLink}
        onCancel={() => setQrLink(null)}
        footer={null}
        width={400}
        centered
      >
        {qrLink ? (
          <div style={{ textAlign: 'center' }}>
            <QRCode value={qrLink.attributedUrl} size={240} />
            <Typography.Paragraph
              copyable={{ icon: <CopyOutlined />, text: qrLink.attributedUrl }}
              style={{ marginTop: 12, wordBreak: 'break-all' }}
            >
              {qrLink.attributedUrl}
            </Typography.Paragraph>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              二维码内容为归因链接（已拼 customer_channel={qrLink.customerChannel}）； 微信内也可用
              scheme：{qrLink.scheme}
            </Typography.Paragraph>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
