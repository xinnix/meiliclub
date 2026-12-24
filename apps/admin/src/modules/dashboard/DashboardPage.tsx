import { Card, Table, Typography, Button, Spin, Empty, Tag } from 'antd';
import { ReloadOutlined, RightOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getTrpcClient } from '../../shared/trpc/trpcClient';
import { useAuth } from '../../shared/auth';
import { OrderStatusTag } from '../product/components/OrderStatusTag';
import { TodoCard } from './TodoCard';
import { SetupProgressBanner } from '../setup';
import type { LooseValue } from '../../types/api';

const { Text } = Typography;

/**
 * 工作台（admin 首页，待办执行视角）。
 *
 * 2026-11-02 看板拆分后瘦身：
 * - 商业结果指标（营收/订单/复购/门店）迁 /insight 经营看板（老板看结果）
 * - AI 效率指标（采纳率/LLM 成本/审计）迁 /opsboard AI 效率看板（管 AI 的人看效率）
 * - 本页只留：问候头 + 今日待办 + 最近订单 + 快捷入口
 * - getOverview 端点不动（待办数字仍与 boss 工具/日报单源 computeTodos）
 *
 * 2026-11-19 受众再校准（路线一）：
 * - 新增「近 7 天经营速览」迷你条（insight:read 持有者可见）：老板登录第一眼有结果数字，
 *   化解「老板兼运营要在经营看板/AI 效率两页来回」的问题；口径复用 getInsightBoard 单源
 * - 快捷入口摘除「经营看板」项（与迷你条右上链接重复）
 * - 今日待办为本页独占（/opsboard 已摘除待办）
 */

const SOURCE_LABELS: Record<string, { text: string; color: string }> = {
  KF_SESSION: { text: 'KF 会话', color: 'blue' },
  MINIAPP: { text: '小程序', color: 'green' },
  ADMIN_MANUAL: { text: '后台手工', color: 'default' },
  POINTS_REDEEM: { text: '积分兑换', color: 'orange' },
  COUPON_REDEEM: { text: '兑换卡', color: 'purple' },
  STORE: { text: '门店消费', color: 'orange' },
};

const fmtMoney = (fen: number) =>
  `¥${(fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return '早上好';
  if (h < 18) return '下午好';
  return '晚上好';
}

/** 本地时区的今日边界（商家浏览器 ≈ UTC+8，规避服务器容器 TZ 差异） */
function todayRange() {
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  const until = new Date(since);
  until.setHours(24, 0, 0, 0);
  return { since: since.toISOString(), until: until.toISOString() };
}

// ============ 近 7 天经营速览（insight:read 持有者可见，口径与经营看板单源） ============

function InsightPulseCard() {
  const navigate = useNavigate();
  const trpc = getTrpcClient() as LooseValue;
  const board = useQuery({
    queryKey: ['dashboard', 'getInsightBoard', 7, 'pulse'],
    queryFn: () => trpc.dashboard.getInsightBoard.query({ days: 7 }),
    refetchInterval: 60_000,
  });
  const kpi = (board.data as LooseValue | undefined)?.kpi as
    | { revenueFen: number; orders: number; avgOrderFen: number }
    | undefined;

  const stats = [
    { label: '近 7 天营收', value: kpi ? fmtMoney(kpi.revenueFen) : '—' },
    { label: '订单量', value: kpi ? String(kpi.orders) : '—' },
    { label: '客单价', value: kpi ? fmtMoney(kpi.avgOrderFen) : '—' },
  ];

  return (
    <Card size="small" bordered={false} style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 48, flexWrap: 'wrap' }}>
        {stats.map((s) => (
          <div key={s.label}>
            <Text type="secondary" style={{ fontSize: 13 }}>
              {s.label}
            </Text>
            <div style={{ fontSize: 22, fontWeight: 600, lineHeight: '32px' }}>{s.value}</div>
          </div>
        ))}
        <a onClick={() => navigate('/insight')} style={{ marginLeft: 'auto' }}>
          经营看板 <RightOutlined style={{ fontSize: 11 }} />
        </a>
      </div>
    </Card>
  );
}

// ============ 快捷入口（按权限动态） ============

function QuickAccessCard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isSuper = user?.roles?.some((r) => r?.slug === 'super_admin') ?? false;
  const can = (p: string) => isSuper || (user?.permissions ?? []).includes(p);

  const entries = [
    ...(can('pos:operate')
      ? [{ key: 'pos', icon: '🧾', label: '收银台开单', to: '/pos', desc: '线下选品 → 扫码收款' }]
      : []),
    ...(can('order:read')
      ? [{ key: 'order', icon: '📦', label: '订单管理', to: '/orders', desc: '发货 / 售后' }]
      : []),
  ];

  if (entries.length === 0) return null;

  return (
    <Card title="快捷入口" bordered={false}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {entries.map((e) => (
          <div
            key={e.key}
            onClick={() => navigate(e.to)}
            style={{
              flex: '1 1 200px',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '14px 16px',
              borderRadius: 8,
              border: '1px solid #f0f0f0',
              cursor: 'pointer',
            }}
            onMouseEnter={(ev) => {
              ev.currentTarget.style.borderColor = '#1677ff';
            }}
            onMouseLeave={(ev) => {
              ev.currentTarget.style.borderColor = '#f0f0f0';
            }}
          >
            <span style={{ fontSize: 24 }}>{e.icon}</span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{e.label}</div>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {e.desc}
              </Text>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

// ============ 最近订单 ============

function RecentOrdersCard() {
  const navigate = useNavigate();
  const trpc = getTrpcClient() as LooseValue;
  const recentOrders = useQuery({
    queryKey: ['order', 'getMany', 'dashboard-recent'],
    queryFn: () => trpc.order.getMany.query({ page: 1, pageSize: 6 }),
    refetchInterval: 60_000,
  });

  const columns = [
    { title: '订单号', dataIndex: 'orderNo', key: 'orderNo', width: 190, ellipsis: true },
    {
      title: '客户',
      key: 'customer',
      width: 120,
      render: (_: unknown, record: LooseValue) => record.contact?.nickname || '-',
    },
    {
      title: '商品/礼品',
      key: 'item',
      width: 160,
      render: (_: unknown, record: LooseValue) => record.product?.name || record.gift?.name || '-',
    },
    {
      title: '来源',
      dataIndex: 'source',
      key: 'source',
      width: 100,
      render: (val: string) => {
        const config = SOURCE_LABELS[val] || { text: val, color: 'default' };
        return <Tag color={config.color}>{config.text}</Tag>;
      },
    },
    {
      title: '金额',
      dataIndex: 'totalAmountFen',
      key: 'totalAmountFen',
      width: 110,
      render: (val: number) => fmtMoney(val),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (status: string) => <OrderStatusTag status={status} />,
    },
    {
      title: '下单时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      render: (val: string) => (
        <Text type="secondary">{new Date(val).toLocaleString('zh-CN')}</Text>
      ),
    },
  ];

  return (
    <Card
      title="最近订单"
      bordered={false}
      extra={
        <a onClick={() => navigate('/orders')}>
          查看全部 <RightOutlined style={{ fontSize: 11 }} />
        </a>
      }
    >
      <Table
        dataSource={recentOrders.data?.items ?? []}
        columns={columns}
        rowKey="id"
        pagination={false}
        size="small"
        loading={recentOrders.isLoading}
        onRow={(record) => ({
          onClick: () => navigate(`/orders/${(record as LooseValue).id}`),
          style: { cursor: 'pointer' },
        })}
        locale={{ emptyText: '暂无订单' }}
      />
    </Card>
  );
}

// ============ 页面 ============

function DashboardPage() {
  const { user } = useAuth();
  const isSuper = user?.roles?.some((r) => r?.slug === 'super_admin') ?? false;
  const can = (p: string) => isSuper || (user?.permissions ?? []).includes(p);
  const canOrder = can('order:read');
  const canKf = can('kf:read');
  const canCopilotTask = can('copilottask:read');
  const canInsight = can('insight:read');

  const trpc = getTrpcClient() as LooseValue;
  const overview = useQuery({
    queryKey: ['dashboard', 'getOverview'],
    queryFn: () => trpc.dashboard.getOverview.query(todayRange()),
    refetchInterval: 60_000,
  });

  const reload = () => {
    overview.refetch();
  };

  const dateStr = new Date().toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  });

  return (
    <div>
      <div
        style={{
          marginBottom: 20,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
        }}
      >
        <div>
          <div style={{ fontSize: 20, fontWeight: 600 }}>
            {greeting()}，{user?.username || '商家'}
          </div>
          <Text type="secondary">{dateStr}</Text>
        </div>
        <Button icon={<ReloadOutlined />} onClick={reload} loading={overview.isFetching}>
          刷新
        </Button>
      </div>

      <SetupProgressBanner />

      {canInsight && <InsightPulseCard />}

      {overview.isLoading ? (
        <Spin size="large" style={{ display: 'block', margin: '120px auto' }} />
      ) : overview.isError || !overview.data ? (
        <Empty description="经营数据加载失败，请点击刷新重试" style={{ marginTop: 80 }} />
      ) : (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 7fr) minmax(0, 5fr)',
              gap: 16,
            }}
          >
            <TodoCard
              todos={overview.data.todos}
              canOrder={canOrder}
              canKf={canKf}
              canCopilotTask={canCopilotTask}
            />
            <QuickAccessCard />
          </div>
          {canOrder && (
            <div style={{ marginTop: 16 }}>
              <RecentOrdersCard />
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default DashboardPage;
