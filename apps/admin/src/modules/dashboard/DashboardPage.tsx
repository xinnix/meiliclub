import { Card, Table, Typography, Button, Spin, Empty, Tag } from 'antd';
import {
  ArrowRightOutlined,
  ReloadOutlined,
  RightOutlined,
  RocketOutlined,
  PayCircleOutlined,
  CustomerServiceOutlined,
  BellOutlined,
  ClockCircleOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getTrpcClient } from '../../shared/trpc/trpcClient';
import { useAuth } from '../../shared/auth';
import { OrderStatusTag } from '../product/components/OrderStatusTag';
import type { LooseValue } from '../../types/api';

const { Text } = Typography;

/**
 * 工作台（admin 首页）
 *
 * 信息架构对齐 PRD §1.3 增长链路：
 * 1. 经营链路（今日）：KF 咨询 → 企微好友 → 成交 → 营收，段间转化率
 * 2. 今日待办：待发货 / 待支付 / 转人工 / 复购跟进（CopilotTask，处理入口在企微侧边栏）
 * 3. AI Copilot 表现：话术采纳率（PRD §1.5 北极星，目标 ≥40%）
 * 4. 最近订单
 */

// —— 单色蓝阶（AntD blue-3..6）：漏斗从浅到深，浅进深出 ——
const FUNNEL_BAR_COLORS = ['#bae0ff', '#91caff', '#69b1ff', '#1677ff'];
// —— 采纳来源四类（categorical，与采纳率报表页 Tag 配色一致；cyan 对比度 WARN 以直接文字标注补偿） ——
const SOURCE_COLORS: Record<string, string> = {
  COPILOT: '#1677ff',
  TASK: '#722ed1',
  PRODUCT_CARD: '#13c2c2',
  COUPON_CARD: '#fa8c16',
};
const SOURCE_NAMES: Record<string, string> = {
  COPILOT: 'AI 话术',
  TASK: '任务跟进',
  PRODUCT_CARD: '产品卡片',
  COUPON_CARD: '兑换卡',
};

const SOURCE_LABELS: Record<string, { text: string; color: string }> = {
  KF_SESSION: { text: 'KF 会话', color: 'blue' },
  MINIAPP: { text: '小程序', color: 'green' },
  ADMIN_MANUAL: { text: '后台手工', color: 'default' },
  POINTS_REDEEM: { text: '积分兑换', color: 'orange' },
  COUPON_REDEEM: { text: '兑换卡', color: 'purple' },
};

interface Overview {
  funnel: { newSessions: number; newFriends: number; paidOrders: number; revenueFen: number };
  totals: {
    contacts: number;
    convertedContacts: number;
    friendsTotal: number;
    totalOrders: number;
    totalRevenueFen: number;
    repurchaseDone: number;
    repurchaseTotal: number;
  };
  todos: {
    toShip: number;
    pendingPayment: number;
    escalatedRecent: number;
    tasksDueToday: number;
    tasksExpired: number;
  };
  copilot: {
    sent30d: number;
    adopted30d: number;
    totalSent: number;
    strategyA: number;
    strategyB: number;
    strategyC: number;
  };
}

const fmtMoney = (fen: number) =>
  `¥${(fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fmtPct = (num: number, den: number) => (den > 0 ? `${Math.round((num / den) * 100)}%` : '—');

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

// ============ 经营链路 ============

function FunnelSegment(props: {
  label: string;
  value: string;
  sub: string;
  barRatio: number;
  color: string;
}) {
  return (
    <div style={{ flex: 1, minWidth: 0 }}>
      <Text type="secondary" style={{ fontSize: 13 }}>
        {props.label}
      </Text>
      <div style={{ fontSize: 28, fontWeight: 600, lineHeight: '40px', marginTop: 2 }}>
        {props.value}
      </div>
      <div
        style={{
          height: 4,
          borderRadius: 2,
          background: '#f0f0f0',
          marginTop: 8,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            height: '100%',
            width: `${Math.round(props.barRatio * 100)}%`,
            background: props.color,
            borderRadius: 2,
          }}
        />
      </div>
      <Text type="secondary" style={{ fontSize: 12, marginTop: 6, display: 'block' }}>
        {props.sub}
      </Text>
    </div>
  );
}

function ConversionArrow({ rate }: { rate: string }) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0 4px',
        minWidth: 56,
        alignSelf: 'center',
        gap: 2,
      }}
    >
      <ArrowRightOutlined style={{ color: '#bfbfbf', fontSize: 14 }} />
      <Text type="secondary" style={{ fontSize: 12 }}>
        {rate}
      </Text>
    </div>
  );
}

function FunnelCard({ o }: { o: Overview }) {
  const { funnel, totals } = o;
  const maxVal = Math.max(funnel.newSessions, 1);
  const stages = [
    {
      label: '今日咨询',
      value: funnel.newSessions,
      sub: `累计客户 ${totals.contacts}`,
      color: FUNNEL_BAR_COLORS[0],
    },
    {
      label: '新增好友',
      value: funnel.newFriends,
      sub: `累计好友 ${totals.friendsTotal}`,
      color: FUNNEL_BAR_COLORS[1],
    },
    {
      label: '今日成交',
      value: funnel.paidOrders,
      sub: `累计订单 ${totals.totalOrders}`,
      color: FUNNEL_BAR_COLORS[2],
    },
    {
      label: '今日营收',
      value: fmtMoney(funnel.revenueFen),
      sub: `累计 ${fmtMoney(totals.totalRevenueFen)}`,
      color: FUNNEL_BAR_COLORS[3],
    },
  ];

  return (
    <Card
      title="今日经营链路"
      bordered={false}
      extra={
        <Text type="secondary" style={{ fontSize: 13 }}>
          累计复购率 {fmtPct(totals.repurchaseDone, totals.repurchaseTotal)}
          <Text type="secondary" style={{ fontSize: 12 }}>
            （{totals.repurchaseDone}/{totals.repurchaseTotal} 位付费客户复购）
          </Text>
        </Text>
      }
    >
      <div style={{ display: 'flex', alignItems: 'stretch' }}>
        {stages.map((s, i) => (
          <div key={s.label} style={{ display: 'flex', flex: 1, minWidth: 0 }}>
            <FunnelSegment
              label={s.label}
              value={typeof s.value === 'number' ? String(s.value) : s.value}
              sub={s.sub}
              barRatio={typeof s.value === 'number' ? s.value / maxVal : 0}
              color={s.color}
            />
            {i < stages.length - 1 && (
              <ConversionArrow
                rate={
                  typeof stages[i].value === 'number' && (stages[i].value as number) > 0
                    ? fmtPct(stages[i + 1].value as number, stages[i].value as number)
                    : '—'
                }
              />
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

// ============ 今日待办 ============

function TodoCard({ o, canOrder, canKf }: { o: Overview; canOrder: boolean; canKf: boolean }) {
  const navigate = useNavigate();
  const t = o.todos;

  const rows = [
    ...(canOrder
      ? [
          {
            key: 'toShip',
            icon: <RocketOutlined />,
            label: '待发货订单',
            count: t.toShip,
            to: '/orders?status=PAID',
          },
          {
            key: 'pendingPayment',
            icon: <PayCircleOutlined />,
            label: '待支付订单',
            count: t.pendingPayment,
            to: '/orders?status=PENDING',
          },
        ]
      : []),
    ...(canKf
      ? [
          {
            key: 'escalated',
            icon: <CustomerServiceOutlined />,
            label: '转人工会话',
            hint: '近 48 小时',
            count: t.escalatedRecent,
            to: '/kf/sessions?state=ESCALATED',
          },
        ]
      : []),
    {
      key: 'tasksDue',
      icon: <BellOutlined />,
      label: '今日到期跟进',
      hint: '在企微侧边栏处理',
      count: t.tasksDueToday,
      to: undefined,
    },
    ...(t.tasksExpired > 0
      ? [
          {
            key: 'tasksExpired',
            icon: <ClockCircleOutlined />,
            label: '已过期跟进任务',
            hint: '超过 30 天未处理',
            count: t.tasksExpired,
            to: undefined,
          },
        ]
      : []),
  ];

  return (
    <Card title="今日待办" bordered={false}>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {rows.map((row) => (
          <div
            key={row.key}
            onClick={row.to ? () => navigate(row.to!) : undefined}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '12px 8px',
              borderRadius: 8,
              cursor: row.to ? 'pointer' : 'default',
              borderBottom: '1px solid #f5f5f5',
            }}
            onMouseEnter={(e) => {
              if (row.to) e.currentTarget.style.background = '#fafafa';
            }}
            onMouseLeave={(e) => {
              if (row.to) e.currentTarget.style.background = 'transparent';
            }}
          >
            <span
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                background: '#f5f5f5',
                color: '#595959',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 15,
                flexShrink: 0,
              }}
            >
              {row.icon}
            </span>
            <span style={{ fontSize: 14 }}>{row.label}</span>
            {row.hint && (
              <Text type="secondary" style={{ fontSize: 12 }}>
                {row.hint}
              </Text>
            )}
            <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                style={{
                  fontSize: 16,
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                  color: row.count > 0 ? '#262626' : '#bfbfbf',
                }}
              >
                {row.count}
              </span>
              {row.to && <RightOutlined style={{ color: '#bfbfbf', fontSize: 11 }} />}
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}

// ============ AI Copilot（北极星） ============

const ADOPTION_TARGET = 0.4;

/** dashboard.getCopilotAnalytics 载荷（本卡只用 summary + bySource 的发送计数） */
interface CopilotReport {
  summary: {
    textStrongRate: number;
    textSent: number;
    textActions: number;
    cardSent: number;
  };
  bySource: { source: string | null; sent: number }[];
}

/**
 * 北极星卡（2026-10-29 口径切换）：大数字 = 话术采纳率（AI 话术+任务跟进，卡片不计入分母），
 * 数据源从 getOverview 的策略计数切到 getCopilotAnalytics（聚合单源）。
 */
function CopilotCard({ report }: { report: CopilotReport | undefined }) {
  const s = report?.summary;
  const rate = s && s.textActions > 0 ? s.textStrongRate : null;
  const sources = (report?.bySource ?? [])
    .filter((r): r is { source: string; sent: number } => !!r.source && !!SOURCE_NAMES[r.source])
    .map((r) => ({
      key: r.source,
      label: SOURCE_NAMES[r.source],
      count: r.sent,
      color: SOURCE_COLORS[r.source],
    }));
  const segs = sources.filter((x) => x.count > 0);

  return (
    <Card title="AI Copilot 表现" bordered={false}>
      <Text type="secondary" style={{ fontSize: 13 }}>
        话术采纳率（近 30 日）
      </Text>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginTop: 2 }}>
        <span style={{ fontSize: 32, fontWeight: 600, lineHeight: '44px' }}>
          {rate === null ? '—' : `${Math.round(rate * 100)}%`}
        </span>
        <Tag color={rate === null ? 'default' : rate >= ADOPTION_TARGET ? 'green' : 'orange'}>
          目标 ≥40%
        </Tag>
      </div>
      {/* Meter：轨道用同色系浅阶，目标线 40% */}
      <div
        style={{
          position: 'relative',
          height: 6,
          borderRadius: 3,
          background: '#e6f4ff',
          marginTop: 12,
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            width: rate === null ? 0 : `${Math.min(rate * 100, 100)}%`,
            background: '#1677ff',
            borderRadius: 3,
          }}
        />
        <div
          style={{
            position: 'absolute',
            left: `${ADOPTION_TARGET * 100}%`,
            top: -3,
            bottom: -3,
            width: 2,
            background: '#595959',
            borderRadius: 1,
          }}
        />
      </div>
      <Text type="secondary" style={{ fontSize: 12, marginTop: 8, display: 'block' }}>
        近 30 日话术采纳 {s ? `${s.textSent}/${s.textActions}` : '-'} 条 · 卡片发送{' '}
        {s?.cardSent ?? 0} 次
      </Text>

      <div style={{ marginTop: 20 }}>
        <Text type="secondary" style={{ fontSize: 13 }}>
          采纳来源分布（近 30 日，按发送计）
        </Text>
        {segs.length > 0 ? (
          <>
            {/* 水平堆叠条，段间 2px 留白 */}
            <div style={{ display: 'flex', gap: 2, height: 8, marginTop: 8 }}>
              {segs.map((s) => (
                <div
                  key={s.key}
                  style={{
                    flex: s.count,
                    background: s.color,
                    borderRadius: 2,
                    minWidth: 8,
                  }}
                />
              ))}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', marginTop: 8 }}>
              {sources.map((s) => (
                <span key={s.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 2,
                      background: s.count > 0 ? s.color : '#d9d9d9',
                    }}
                  />
                  <Text style={{ fontSize: 12 }}>{s.label}</Text>
                  <Text
                    type="secondary"
                    style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}
                  >
                    {s.count}
                  </Text>
                </span>
              ))}
            </div>
          </>
        ) : (
          <Text type="secondary" style={{ fontSize: 12, marginTop: 8, display: 'block' }}>
            暂无采纳数据——在企微侧边栏发送话术后自动统计
          </Text>
        )}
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
          onClick: () => navigate(`/orders/${record.id}`),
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
  // 权限判断（沿用 AdminLayout 的 super_admin 模式）
  const isSuper = user?.roles?.some((r) => r?.slug === 'super_admin') ?? false;
  const can = (p: string) => isSuper || (user?.permissions ?? []).includes(p);
  const canOrder = can('order:read');
  const canKf = can('kf:read');

  const trpc = getTrpcClient() as LooseValue;
  const overview = useQuery({
    queryKey: ['dashboard', 'getOverview'],
    queryFn: () => trpc.dashboard.getOverview.query(todayRange()),
    refetchInterval: 60_000,
  });
  // 北极星卡数据（getCopilotAnalytics 挂 copilot:read，无权限不查询，卡片显示「—」）
  const canCopilot = can('copilot:read');
  const copilotReport = useQuery({
    queryKey: ['dashboard', 'getCopilotAnalytics', 30],
    queryFn: () => trpc.dashboard.getCopilotAnalytics.query({ days: 30 }),
    enabled: canCopilot,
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

      {overview.isLoading ? (
        <Spin size="large" style={{ display: 'block', margin: '120px auto' }} />
      ) : overview.isError || !overview.data ? (
        <Empty description="经营数据加载失败，请点击刷新重试" style={{ marginTop: 80 }} />
      ) : (
        <>
          <FunnelCard o={overview.data} />
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 7fr) minmax(0, 5fr)',
              gap: 16,
              marginTop: 16,
            }}
          >
            <TodoCard o={overview.data} canOrder={canOrder} canKf={canKf} />
            <CopilotCard report={canCopilot ? copilotReport.data : undefined} />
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
