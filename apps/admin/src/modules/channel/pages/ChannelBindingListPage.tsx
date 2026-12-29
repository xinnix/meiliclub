import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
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
  Table,
  Tag,
  Timeline,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import { SwapOutlined, HistoryOutlined, TeamOutlined } from '@ant-design/icons';
import { useInvalidate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import {
  resolveCustomerDisplayName,
  resolveCustomerDisplayPhone,
  resolveSecondaryUsername,
} from '../../../shared/utils/customer-display';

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
  staffWecomAdded?: boolean;
  staffWecomAddedAt?: string | null;
  user: {
    id: string;
    username: string | null;
    nickname: string | null;
    phone: string | null;
  } | null;
  contactNickname?: string | null;
  contactPhone?: string | null;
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
  ITEMCODE_SCAN: '扫码绑店',
  REFERRAL_SHARE: '商品分享继承',
};

/** 美容师下挂汇总（advisor.listWithCustomers） */
interface AdvisorSummaryRow {
  storeStaffId: string;
  staffName: string;
  storeName: string | null;
  employee: { id: string; name: string; wecomUserid: string } | null;
  wecomPaired: boolean;
  customerCount: number;
  wecomAddedCount?: number;
  storeCount: number;
  lastAddedAt: string | null;
}

/** 单个美容师下挂用户（advisor.customers） */
interface AdvisorCustomerRow {
  bindingId: string;
  userId: string;
  nickname: string | null;
  username: string | null;
  phone: string | null;
  contactNickname?: string | null;
  contactPhone?: string | null;
  boundAt: string;
  store: { id: string; name: string } | null;
  source: string;
  staffWecomAdded?: boolean;
  staffWecomAddedAt?: string | null;
  ownerEmployeeId: string | null;
  ownerName: string | null;
  ownerConsistent: boolean;
  ownerMismatch: boolean;
  lastActiveAt: string | null;
}

interface AdvisorCustomersResponse {
  staff: {
    storeStaffId: string;
    staffName: string;
    storeName: string | null;
    employee: { id: string; name: string; wecomUserid: string } | null;
    wecomPaired: boolean;
  } | null;
  items: AdvisorCustomerRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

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
      resolveCustomerDisplayName({
        userId: record.user?.id,
        nickname: record.user?.nickname,
        username: record.user?.username,
        contactNickname: record.contactNickname,
      }),
  },
  {
    title: '手机号',
    key: 'phone',
    width: 130,
    render: (_v, record) =>
      resolveCustomerDisplayPhone({
        phone: record.user?.phone,
        contactPhone: record.contactPhone,
      }),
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
    width: 180,
    render: (_v, record) =>
      record.storeStaff ? (
        <Space size={4} wrap>
          <span>{record.storeStaff.name}</span>
          {record.staffWecomAdded === false ? (
            <Tag color="gold">待加企微</Tag>
          ) : (
            <Tag color="success">已加企微</Tag>
          )}
        </Space>
      ) : (
        '-'
      ),
  },
  {
    title: '来源',
    dataIndex: 'source',
    key: 'source',
    width: 120,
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

const advisorCustomerColumns: ColumnType<AdvisorCustomerRow>[] = [
  {
    title: '用户',
    key: 'user',
    width: 150,
    render: (_v, record) => {
      const input = {
        userId: record.userId,
        nickname: record.nickname,
        username: record.username,
        contactNickname: record.contactNickname,
      };
      const secondary = resolveSecondaryUsername(input);
      return (
        <Space direction="vertical" size={0}>
          <span>{resolveCustomerDisplayName(input)}</span>
          {secondary && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {secondary}
            </Typography.Text>
          )}
        </Space>
      );
    },
  },
  {
    title: '手机号',
    key: 'phone',
    width: 120,
    render: (_v, record) =>
      resolveCustomerDisplayPhone({
        phone: record.phone,
        contactPhone: record.contactPhone,
      }),
  },
  {
    title: '绑定门店',
    key: 'store',
    width: 130,
    ellipsis: true,
    render: (_v, record) => record.store?.name ?? '-',
  },
  {
    title: '来源',
    dataIndex: 'source',
    key: 'source',
    width: 115,
    render: (v: string) => SOURCE_LABELS[v] ?? v,
  },
  {
    title: '企微状态',
    key: 'staffWecomAdded',
    width: 100,
    render: (_v, record) =>
      record.staffWecomAdded === false ? (
        <Tag color="gold">待加企微</Tag>
      ) : (
        <Tag color="success">已加企微</Tag>
      ),
  },
  {
    title: '归属销售',
    key: 'owner',
    width: 160,
    render: (_v, record) => (
      <Space size={4} wrap>
        <span>{record.ownerName || '无主'}</span>
        {record.ownerMismatch && (
          <Tooltip title="企微归属销售与该美容师配对的企微成员不一致（改派归属不改绑定）">
            <Tag color="warning">归属不一致</Tag>
          </Tooltip>
        )}
      </Space>
    ),
  },
  { title: '加好友时间', dataIndex: 'boundAt', key: 'boundAt', width: 160, render: fmtTime },
  {
    title: '最近活跃',
    dataIndex: 'lastActiveAt',
    key: 'lastActiveAt',
    width: 160,
    render: fmtTime,
  },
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

  // —— 专属顾问汇总（按美容师看下挂已加企微用户）——
  const [advisorSummary, setAdvisorSummary] = useState<AdvisorSummaryRow[]>([]);
  const [advisorStaffTarget, setAdvisorStaffTarget] = useState<AdvisorSummaryRow | null>(null);
  const [advisorData, setAdvisorData] = useState<AdvisorCustomersResponse | null>(null);
  const [advisorLoading, setAdvisorLoading] = useState(false);
  const [advisorPage, setAdvisorPage] = useState(1);
  const advisorPageSize = 20;

  const loadAdvisorSummary = useCallback(async () => {
    try {
      const res = await getTrpcClient().channel.advisor.listWithCustomers.query({
        page: 1,
        pageSize: 200,
      });
      setAdvisorSummary(res.items as AdvisorSummaryRow[]);
    } catch {
      // 汇总为辅助信息，失败不阻断绑定列表
      setAdvisorSummary([]);
    }
  }, []);

  const loadAdvisorCustomers = useCallback(
    async (storeStaffId: string, page: number) => {
      setAdvisorLoading(true);
      try {
        const res = await getTrpcClient().channel.advisor.customers.query({
          storeStaffId,
          page,
          pageSize: advisorPageSize,
        });
        setAdvisorData(res as AdvisorCustomersResponse);
      } catch (err) {
        message.error(err instanceof Error ? err.message : '加载下挂用户失败');
      } finally {
        setAdvisorLoading(false);
      }
    },
    [message, advisorPageSize],
  );

  function openAdvisorCustomers(row: AdvisorSummaryRow) {
    setAdvisorStaffTarget(row);
    setAdvisorData(null);
    setAdvisorPage(1);
    void loadAdvisorCustomers(row.storeStaffId, 1);
  }

  useEffect(() => {
    void loadAdvisorSummary();
  }, [loadAdvisorSummary]);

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
        title="客户渠道绑定"
        columns={columns}
        hideCreateButton
        renderHeader={() => (
          <>
            <div style={{ marginBottom: 12 }}>
              <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600, color: '#1F1B2E' }}>
                客户渠道绑定
              </h1>
              <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                查看与代客换绑顾客归属门店；按美容师可快速下钻查看其名下已加企微顾客
              </Typography.Text>
            </div>
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 14 }}
              message="口径说明：专属美容师 = 已加企微绑定关系（决定顾客门店与分账归因）；归属销售 = 企微侧边栏任务派单归属（改派归属不影响门店绑定）。"
            />
            <div style={{ marginBottom: 16 }}>
              <Space wrap size={8}>
                <TeamOutlined />
                <span>按美容师查看下挂已加企微顾客：</span>
                <Select
                  style={{ width: 320 }}
                  showSearch
                  allowClear
                  placeholder="选择美容师查看下挂顾客明细"
                  optionFilterProp="label"
                  value={advisorStaffTarget?.storeStaffId}
                  options={advisorSummary.map((row) => ({
                    value: row.storeStaffId,
                    label: `${row.staffName}${row.employee ? `（${row.employee.name}）` : '（未配对企微成员）'} · ${row.customerCount}人`,
                  }))}
                  onChange={(value) => {
                    const hit = advisorSummary.find((row) => row.storeStaffId === value);
                    if (hit) openAdvisorCustomers(hit);
                    else setAdvisorStaffTarget(null);
                  }}
                />
              </Space>
            </div>
          </>
        )}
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
          {
            field: 'source',
            type: 'select',
            placeholder: '全部来源',
            width: 160,
            options: [
              { value: 'STORE_CLAIM', label: '领券选店' },
              { value: 'WECOM_ADD', label: '企微加好友' },
              { value: 'ITEMCODE_SCAN', label: '扫码绑店' },
              { value: 'REFERRAL_SHARE', label: '商品分享继承' },
              { value: 'ADMIN', label: '后台指定' },
              { value: 'MIGRATION', label: '存量迁移' },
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
        title={`下挂用户${advisorStaffTarget ? ` — ${advisorStaffTarget.staffName}` : ''}`}
        width={900}
        open={!!advisorStaffTarget}
        onClose={() => setAdvisorStaffTarget(null)}
        destroyOnClose
      >
        {!advisorData && advisorLoading && (
          <div style={{ textAlign: 'center', padding: 32 }}>
            <Spin />
          </div>
        )}
        {advisorData?.staff && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Space size={8} wrap>
              <span>
                美容师：<b>{advisorData.staff.staffName}</b>
                {advisorData.staff.storeName ? ` · ${advisorData.staff.storeName}` : ''}
              </span>
              {advisorData.staff.employee ? (
                <Tag color="success">
                  已配对企微成员：{advisorData.staff.employee.name}（
                  {advisorData.staff.employee.wecomUserid}）
                </Tag>
              ) : (
                <Tag color="warning">未配对企微成员</Tag>
              )}
              <Tag color="blue">下挂已加企微 {advisorData.total} 人</Tag>
            </Space>
            <Table<AdvisorCustomerRow>
              rowKey="bindingId"
              size="small"
              loading={advisorLoading}
              columns={advisorCustomerColumns}
              dataSource={advisorData.items}
              pagination={{
                current: advisorPage,
                pageSize: advisorPageSize,
                total: advisorData.total,
                showSizeChanger: false,
                onChange: (page) => {
                  setAdvisorPage(page);
                  if (advisorStaffTarget) {
                    void loadAdvisorCustomers(advisorStaffTarget.storeStaffId, page);
                  }
                },
              }}
              scroll={{ x: 980 }}
            />
          </Space>
        )}
      </Drawer>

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
