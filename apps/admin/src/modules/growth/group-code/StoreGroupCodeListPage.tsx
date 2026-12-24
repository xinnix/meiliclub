import { useState } from 'react';
import { App as AntApp, Button, Image, Modal, Popconfirm, Space, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { CopyOutlined, DownloadOutlined, QrcodeOutlined, PlusOutlined } from '@ant-design/icons';
import { useInvalidate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { StoreGroupCodeCreateDrawer } from './components/StoreGroupCodeCreateDrawer';
import { StoreGroupCodeEditForm } from './components/StoreGroupCodeEditForm';

interface GroupChatRow {
  id: string;
  chatId: string;
  name: string | null;
  ownerUserid: string | null;
  memberCount: number;
  customerCount: number;
  isSeed: boolean;
  status: 'NORMAL' | 'DISMISSED';
}

interface StoreGroupCodeRecord {
  id: string;
  storeId: string;
  name: string;
  state: string;
  joinWayConfigId: string;
  qrUrl?: string | null;
  remark?: string | null;
  autoCreateRoom: boolean;
  roomBaseName?: string | null;
  roomBaseId: number;
  seedChatIds: string[];
  status: 'ACTIVE' | 'DISABLED';
  seedCount?: number;
  chatCount?: number;
  totalMembers?: number;
  totalCustomers?: number;
  store?: { id: string; name: string; status?: string } | null;
  chats?: GroupChatRow[];
  updatedAt: string;
  [key: string]: unknown;
}

const STATUS_OPTIONS = [
  { label: '启用', value: 'ACTIVE' },
  { label: '停用', value: 'DISABLED' },
];

/**
 * 门店客户群（群活码）列表：
 * 一店一个企微「客户群-加入群聊」码，满员由企微自动新建群；只展示群级统计，不落群成员绑定。
 */
export function StoreGroupCodeListPage() {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [qrRecord, setQrRecord] = useState<StoreGroupCodeRecord | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  const refreshList = () => invalidate({ resource: 'storeGroupCode', invalidates: ['list'] });

  async function handleSync(record: StoreGroupCodeRecord) {
    setSyncingId(record.id);
    try {
      const res = await getTrpcClient().storeGroupCode.sync.mutate({ id: record.id });
      message.success(
        `同步完成：${res.synced} 个群（正常 ${res.chatCount} 个 / 已解散 ${res.dismissedCount ?? 0} 个）`,
      );
      refreshList();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '同步失败');
    } finally {
      setSyncingId(null);
    }
  }

  async function handleSetStatus(record: StoreGroupCodeRecord, status: 'ACTIVE' | 'DISABLED') {
    try {
      await getTrpcClient().storeGroupCode.setStatus.mutate({ id: record.id, status });
      message.success(
        status === 'DISABLED'
          ? '已停用，二维码失效（已建好的群不受影响）'
          : '已启用，新二维码已生成',
      );
      refreshList();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '操作失败');
    }
  }

  async function handleDelete(record: StoreGroupCodeRecord) {
    try {
      await getTrpcClient().storeGroupCode.delete.mutate({ id: record.id });
      message.success('已删除（已建好的客户群不受影响）');
      refreshList();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除失败');
    }
  }

  const columns: ColumnType<StoreGroupCodeRecord>[] = [
    {
      title: '门店',
      key: 'store',
      width: 160,
      ellipsis: true,
      render: (_, r) => r.store?.name ?? '-',
    },
    { title: '配置名', dataIndex: 'name', key: 'name', width: 170, ellipsis: true },
    {
      title: '种子群数',
      key: 'seedCount',
      width: 90,
      render: (_, r) => r.seedCount ?? r.seedChatIds?.length ?? 0,
    },
    {
      title: '当前群数 / 总人数',
      key: 'chatStats',
      width: 180,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <span>{`${r.chatCount ?? 0} 群 / ${r.totalMembers ?? 0} 人`}</span>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            外部客户 {r.totalCustomers ?? 0} 人
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: '自动扩群',
      key: 'autoRoom',
      width: 170,
      ellipsis: true,
      render: (_, r) =>
        r.autoCreateRoom
          ? `${r.roomBaseName ?? '-'} + 序号（起始 ${r.roomBaseId ?? 1}）`
          : '未开启',
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 80,
      render: (s: StoreGroupCodeRecord['status']) =>
        s === 'ACTIVE' ? <Tag color="success">启用</Tag> : <Tag color="default">停用</Tag>,
    },
    {
      title: '二维码',
      dataIndex: 'qrUrl',
      key: 'qrUrl',
      width: 80,
      render: (val: string | null | undefined, record) =>
        val ? (
          <Image
            width={40}
            src={val}
            preview={false}
            alt={`${record.name} 群二维码`}
            onClick={() => setQrRecord(record)}
            style={{ cursor: 'pointer' }}
          />
        ) : (
          <Tag>待生成</Tag>
        ),
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 150,
      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
    },
  ];

  return (
    <>
      <StandardListPage<StoreGroupCodeRecord>
        resource="storeGroupCode"
        title="门店群"
        columns={columns}
        formComponent={StoreGroupCodeEditForm}
        formLayoutMode="drawer"
        formWidth={640}
        showDefaultRowActions
        hideCreateButton
        hideDeleteRow={() => true}
        specialActions={
          <PermissionGuard permission="groupcode:create">
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
              新建门店群码
            </Button>
          </PermissionGuard>
        }
        searchFields={[{ field: 'search', placeholder: '搜索配置名 / 门店名 / state' }]}
        filterFields={[
          { field: 'status', type: 'select', options: STATUS_OPTIONS, placeholder: '状态' },
        ]}
        permissions={{
          create: 'groupcode:create',
          update: 'groupcode:update',
          delete: 'groupcode:delete',
        }}
        renderRowActions={(record) => (
          <Space size={8}>
            <a onClick={() => setQrRecord(record)}>
              <QrcodeOutlined /> 二维码
            </a>
            <a
              onClick={() => {
                if (syncingId === record.id) return;
                void handleSync(record);
              }}
            >
              {syncingId === record.id ? '同步中…' : '同步'}
            </a>
            {record.status === 'ACTIVE' ? (
              <Popconfirm
                title="停用后二维码将失效（已建好的群不受影响），确定停用？"
                okButtonProps={{ danger: true }}
                onConfirm={() => handleSetStatus(record, 'DISABLED')}
              >
                <a style={{ color: '#cf1322' }}>停用</a>
              </Popconfirm>
            ) : (
              <Popconfirm
                title="启用将重新生成二维码（旧码作废），确定启用？"
                onConfirm={() => handleSetStatus(record, 'ACTIVE')}
              >
                <a style={{ color: '#389e0d' }}>启用</a>
              </Popconfirm>
            )}
            <Popconfirm
              title="删除配置后二维码失效；已建好的客户群不受影响"
              okButtonProps={{ danger: true }}
              onConfirm={() => handleDelete(record)}
            >
              <a style={{ color: '#cf1322' }}>删除</a>
            </Popconfirm>
          </Space>
        )}
      />

      <StoreGroupCodeCreateDrawer
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={refreshList}
      />

      <Modal
        title={`门店群二维码 · ${qrRecord?.store?.name ?? ''} ${qrRecord?.name ?? ''}`}
        open={!!qrRecord}
        onCancel={() => setQrRecord(null)}
        footer={null}
        width={380}
        centered
      >
        {qrRecord?.qrUrl ? (
          <div style={{ textAlign: 'center' }}>
            <Image
              src={qrRecord.qrUrl}
              alt="门店客户群二维码"
              style={{ width: '100%', borderRadius: 8 }}
            />
            <Space style={{ marginTop: 12 }} wrap>
              <Button
                icon={<CopyOutlined />}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(qrRecord.qrUrl!);
                    message.success('已复制二维码链接');
                  } catch {
                    message.error('复制失败，请手动复制图片地址');
                  }
                }}
              >
                复制链接
              </Button>
              <Button
                icon={<DownloadOutlined />}
                href={qrRecord.qrUrl}
                target="_blank"
                rel="noreferrer"
              >
                打开 / 下载二维码
              </Button>
            </Space>
            <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
              客户扫码加入门店客户群；群满员后企微按「{qrRecord.roomBaseName ?? '群名前缀'} +
              序号」自动新建群，新群默认仍归入本配置。
              {qrRecord.status === 'DISABLED' && '（当前配置已停用，二维码已失效）'}
            </Typography.Paragraph>
            <Typography.Paragraph type="secondary" style={{ marginTop: 6, marginBottom: 0 }}>
              删除配置不影响已建好的群。
            </Typography.Paragraph>
          </div>
        ) : (
          <Typography.Paragraph type="secondary" style={{ textAlign: 'center', padding: 24 }}>
            二维码待生成：企微凭证未配置时仅保存记录，配置后可停用再启用生成。
          </Typography.Paragraph>
        )}
      </Modal>
    </>
  );
}
