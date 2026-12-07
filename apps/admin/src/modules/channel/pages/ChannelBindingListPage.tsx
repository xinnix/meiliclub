import { useCallback, useEffect, useState } from 'react';
import {
  App as AntApp,
  Button,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Modal,
  Select,
  Space,
  Spin,
  Tag,
  Timeline,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import { SwapOutlined, HistoryOutlined } from '@ant-design/icons';
import { useInvalidate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';

/**
 * 渠道绑定管理（A-P3 / C4）：
 * - 按顾客搜索 ACTIVE 绑定（用户名/昵称/手机号），展示门店、美容师、来源与时间；
 * - 代客换绑：与顾客自助同一套语义（12 个月内最多 2 次），来源记 ADMIN；
 * - 绑定历史：REPLACED/ENDED 链按 replacedById 串联。
 */

interface BindingRecord {
  id: string;
  source: string;
  status: string;
  createdAt: string;
  dealerExternalId: number | null;
  user: {
    id: string;
    username: string | null;
    nickname: string | null;
    phone: string | null;
  } | null;
  store: { id: string; name: string; status: string } | null;
  storeStaff: { id: string; name: string; storeId: string | null } | null;
  [key: string]: unknown;
}

interface HistoryRecord extends BindingRecord {
  replacedById: string | null;
  replacedBy: {
    id: string;
    status: string;
    storeId: string | null;
    createdAt: string;
    store: { name: string } | null;
  } | null;
}

const SOURCE_LABELS: Record<string, string> = {
  STORE_CLAIM: '领券选店',
  WECOM_ADD: '企微加好友',
  MIGRATION: '存量迁移',
  ADMIN: '后台指定',
};

const STATUS_LABELS: Record<string, string> = {
  ACTIVE: '生效',
  REPLACED: '已换绑',
  ENDED: '已结束',
};

const fmtTime = (v?: string | null) => (v ? new Date(v).toLocaleString('zh-CN') : '-');

const columns: ColumnType<BindingRecord>[] = [
  {
    title: '顾客',
    key: 'user',
    width: 180,
    render: (_v, record) =>
      record.user?.nickname || record.user?.username || record.user?.id || '-',
  },
  {
    title: '手机号',
    key: 'phone',
    width: 130,
    render: (_v, record) => record.user?.phone ?? '-',
  },
  {
    title: '绑定门店',
    key: 'store',
    width: 170,
    ellipsis: true,
    render: (_v, record) =>
      record.store ? (
        <Space size={4}>
          <span>{record.store.name}</span>
          {record.store.status !== 'ACTIVE' && <Tag>已停用</Tag>}
        </Space>
      ) : (
        '-'
      ),
  },
  {
    title: '专属美容师',
    key: 'storeStaff',
    width: 130,
    render: (_v, record) => record.storeStaff?.name ?? '-',
  },
  {
    title: '来源',
    dataIndex: 'source',
    key: 'source',
    width: 110,
    render: (v: string) => SOURCE_LABELS[v] ?? v,
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 90,
    render: (v: string) => {
      const color = v === 'ACTIVE' ? 'success' : v === 'REPLACED' ? 'warning' : 'default';
      return <Tag color={color}>{STATUS_LABELS[v] ?? v}</Tag>;
    },
  },
  { title: '绑定时间', dataIndex: 'createdAt', key: 'createdAt', width: 160, render: fmtTime },
];

export function ChannelBindingListPage() {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [rebindTarget, setRebindTarget] = useState<BindingRecord | null>(null);
  const [rebinding, setRebinding] = useState(false);
  const [stores, setStores] = useState<Array<{ value: string; label: string }>>([]);
  const [historyTarget, setHistoryTarget] = useState<BindingRecord | null>(null);
  const [history, setHistory] = useState<HistoryRecord[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [form] = Form.useForm();

  const loadStores = useCallback(async () => {
    try {
      const res = await getTrpcClient().store.getMany.query({
        page: 1,
        limit: 200,
        where: { status: 'ACTIVE' },
      });
      setStores(
        (res.items as Array<{ id: string; name: string }>).map((s) => ({
          value: s.id,
          label: s.name,
        })),
      );
    } catch {
      // 门店下拉失败不阻断列表；换绑 Modal 内会提示可搜索重试
      setStores([]);
    }
  }, []);

  useEffect(() => {
    void loadStores();
  }, [loadStores]);

  // Modal 首次打开时 Form 才挂载：重置放到挂载后的 effect
  useEffect(() => {
    if (rebindTarget) form.resetFields();
  }, [rebindTarget, form]);

  function openRebind(record: BindingRecord) {
    setRebindTarget(record);
  }

  async function submitRebind() {
    if (!rebindTarget?.user) return;
    const values = await form.validateFields();
    setRebinding(true);
    try {
      await getTrpcClient().channel.binding.rebind.mutate({
        userId: rebindTarget.user.id,
        storeId: values.storeId,
      });
      message.success('已代客换绑；旧绑定已留审计，新绑定立即生效');
      setRebindTarget(null);
      invalidate({ resource: 'channel.binding', invalidates: ['list'] });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '换绑失败');
    } finally {
      setRebinding(false);
    }
  }

  async function openHistory(record: BindingRecord) {
    if (!record.user) return;
    setHistoryTarget(record);
    setHistory([]);
    setHistoryLoading(true);
    try {
      const items = await getTrpcClient().channel.binding.history.query({
        userId: record.user.id,
      });
      setHistory(items as HistoryRecord[]);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '历史查询失败');
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }

  return (
    <>
      <StandardListPage<BindingRecord>
        resource="channel.binding"
        title="渠道绑定"
        columns={columns}
        hideCreateButton
        searchFields={[
          { field: 'search', placeholder: '搜索顾客用户名 / 昵称 / 手机号', width: 280 },
        ]}
        filterFields={[
          {
            field: 'status',
            type: 'select',
            placeholder: '状态（默认生效）',
            width: 160,
            options: [
              { value: 'ACTIVE', label: '生效' },
              { value: 'REPLACED', label: '已换绑' },
              { value: 'ENDED', label: '已结束' },
            ],
          },
        ]}
        permissions={{ update: 'channel:update' }}
        renderRowActions={(record) => (
          <Space size={4}>
            <PermissionGuard permission="channel:update">
              <Button
                type="link"
                size="small"
                icon={<SwapOutlined />}
                disabled={!record.user}
                onClick={() => openRebind(record)}
              >
                换绑
              </Button>
            </PermissionGuard>
            <Button
              type="link"
              size="small"
              icon={<HistoryOutlined />}
              disabled={!record.user}
              onClick={() => void openHistory(record)}
            >
              历史
            </Button>
          </Space>
        )}
      />

      <Modal
        title="代客换绑门店"
        open={!!rebindTarget}
        onCancel={() => setRebindTarget(null)}
        onOk={() => void submitRebind()}
        confirmLoading={rebinding}
        destroyOnClose
        okText="确认换绑"
      >
        <Typography.Paragraph type="secondary">
          顾客：{rebindTarget?.user?.nickname || rebindTarget?.user?.username || '-'}
          ；当前门店：{rebindTarget?.store?.name ?? '未绑定'}。换绑受 12 个月内最多 2
          次限制（当前门店已停用时不计次），旧绑定会保留审计记录。
        </Typography.Paragraph>
        <Form form={form} layout="vertical">
          <Form.Item
            name="storeId"
            label="目标门店"
            rules={[{ required: true, message: '请选择目标门店' }]}
          >
            <Select
              showSearch
              placeholder="搜索并选择门店"
              options={stores}
              filterOption={(input, option) =>
                (option?.label ?? '').toString().toLowerCase().includes(input.toLowerCase())
              }
            />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        title="绑定历史"
        width={560}
        open={!!historyTarget}
        onClose={() => setHistoryTarget(null)}
        destroyOnClose
      >
        {historyTarget?.user && (
          <Descriptions size="small" column={1} style={{ marginBottom: 16 }}>
            <Descriptions.Item label="顾客">
              {historyTarget.user.nickname || historyTarget.user.username || historyTarget.user.id}
            </Descriptions.Item>
            <Descriptions.Item label="手机号">{historyTarget.user.phone ?? '-'}</Descriptions.Item>
          </Descriptions>
        )}
        {historyLoading ? (
          <div style={{ textAlign: 'center', padding: 32 }}>
            <Spin />
          </div>
        ) : !history || history.length === 0 ? (
          <Empty description="暂无绑定记录" />
        ) : (
          <Timeline
            items={history.map((item) => ({
              color:
                item.status === 'ACTIVE' ? 'green' : item.status === 'REPLACED' ? 'orange' : 'gray',
              children: (
                <Space direction="vertical" size={2}>
                  <Space size={6}>
                    <Tag color={item.status === 'ACTIVE' ? 'success' : 'default'}>
                      {STATUS_LABELS[item.status] ?? item.status}
                    </Tag>
                    <span>{item.store?.name ?? '未绑定门店'}</span>
                    {item.storeStaff?.name && <span>· 美容师 {item.storeStaff.name}</span>}
                  </Space>
                  <Typography.Text type="secondary">
                    {SOURCE_LABELS[item.source] ?? item.source} · {fmtTime(item.createdAt)}
                  </Typography.Text>
                  {item.replacedBy && (
                    <Typography.Text type="secondary">
                      换绑后 →{item.replacedBy.store?.name ?? item.replacedBy.storeId ?? '未知门店'}
                      （{STATUS_LABELS[item.replacedBy.status] ?? item.replacedBy.status} ·{' '}
                      {fmtTime(item.replacedBy.createdAt)}）
                    </Typography.Text>
                  )}
                </Space>
              ),
            }))}
          />
        )}
      </Drawer>
    </>
  );
}
