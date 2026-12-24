import { useMemo, useState } from 'react';
import { Card, Table, Typography, Button, Spin, Empty, Segmented, Select, Tag, Space } from 'antd';
import { QuestionCircleOutlined, RightOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { useAuth } from '../../../shared/auth';
import { PageHeader } from '../../../shared/components';
import type { LooseValue } from '../../../types/api';

const { Text } = Typography;

/**
 * 经营看板（老板视角：只看商业结果）。
 * 数据源 dashboard.getInsightBoard（聚合单源 insight-agg.ts，与 boss agent 工具同口径）：
 * - 营收 = PAID_LIKE × REVENUE_ORDER_SOURCES（含门店 STORE，排除 0 元兑换单）
 * - 公域 GMV = ExternalOrder 已核销，独立 KPI 不并入私域曲线（防双计，卡片标注口径）
 * - 复购 = 窗口期 contactId ∪ userId 任一主体 ≥2 单（归并线下会员，与工作台历史口径不同）
 */

// —— 营收来源四类（堆叠图配色，对齐订单来源 Tag 色系） ——
const SOURCE_STACK_COLORS: Record<string, string> = {
  KF_SESSION: '#1677ff',
  MINIAPP: '#52c41a',
  ADMIN_MANUAL: '#8c8c8c',
  STORE: '#fa8c16',
};
const SOURCE_STACK_NAMES: Record<string, string> = {
  KF_SESSION: 'KF 会话',
  MINIAPP: '小程序',
  ADMIN_MANUAL: '后台手工',
  STORE: '门店收银',
};

const fmtMoney = (fen: number) =>
  `¥${(fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtMoneyShort = (fen: number) =>
  fen >= 100_000_000
    ? `¥${(fen / 100_000_000).toFixed(2)} 亿`
    : fen >= 1_000_000
      ? `¥${(fen / 1_000_000).toFixed(1)} 万`
      : fmtMoney(fen);

interface InsightBoard {
  kpi: {
    revenueFen: number;
    orders: number;
    avgOrderFen: number;
    externalGmvFen: number;
    externalRedeemed: number;
    repurchaseDone: number;
    repurchaseTotal: number;
  };
  revenueTrend: {
    since: string;
    until: string;
    totalRevenueFen: number;
    totalOrders: number;
    series: { date: string; revenueFen: number; revenueYuan: string; orders: number }[];
    bySourceDaily: {
      date: string;
      KF_SESSION: number;
      MINIAPP: number;
      ADMIN_MANUAL: number;
      STORE: number;
    }[];
    bySource: { source: string; revenueFen: number }[];
  };
  productRank: {
    items: {
      rank: number;
      productId: string;
      productName: string;
      category: string | null;
      orderCount: number;
      revenueFen: number;
    }[];
  };
  customerGrowth: { series: { date: string; contacts: number; users: number }[] };
  storeBreakdown: {
    items: { storeId: string; storeName: string; orderCount: number; revenueFen: number }[];
  };
}

function KpiCard(props: { title: string; value: string; sub?: React.ReactNode }) {
  return (
    <Card size="small" bordered={false}>
      <Text type="secondary" style={{ fontSize: 13 }}>
        {props.title}
      </Text>
      <div style={{ fontSize: 24, fontWeight: 600, lineHeight: '34px', marginTop: 2 }}>
        {props.value}
      </div>
      {props.sub && (
        <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 2 }}>
          {props.sub}
        </Text>
      )}
    </Card>
  );
}

function ChartCard({
  title,
  extra,
  children,
}: {
  title: string;
  extra?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card size="small" bordered={false} title={title} extra={extra}>
      {children}
    </Card>
  );
}

function InsightBoardPage() {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [storeId, setStoreId] = useState<string | undefined>(undefined);
  const [trendView, setTrendView] = useState<'revenue' | 'bySource'>('revenue');
  const navigate = useNavigate();
  const { user } = useAuth();
  const isSuper = user?.roles?.some((r) => r?.slug === 'super_admin') ?? false;
  const can = (p: string) => isSuper || (user?.permissions ?? []).includes(p);

  const trpc = getTrpcClient() as LooseValue;
  const board = useQuery({
    queryKey: ['dashboard', 'getInsightBoard', days, storeId],
    queryFn: () => trpc.dashboard.getInsightBoard.query({ days, storeId }),
    refetchInterval: 60_000,
  });
  const yesterday = dayjs().subtract(1, 'day').format('YYYY-MM-DD');
  const storeHealthSummary = useQuery({
    queryKey: ['dashboard', 'getStoreHealth', yesterday, 'summary-card'],
    queryFn: () => trpc.dashboard.getStoreHealth.query({ date: yesterday }),
    retry: false,
  });
  // 门店筛选：store:read 权限才加载（无权限静默隐藏筛选器）
  const canStore = can('store:read');
  const stores = useQuery({
    queryKey: ['store', 'getMany', 'insight-filter'],
    queryFn: () => trpc.store.getMany.query({ page: 1, pageSize: 100 }),
    enabled: canStore,
    retry: false,
  });

  const boardData = board.data as InsightBoard | undefined;
  const trendChart = useMemo(
    () =>
      (boardData?.revenueTrend.series ?? []).map((p) => ({
        date: p.date.slice(5), // MM-DD
        revenueYuan: p.revenueFen / 100,
        orders: p.orders,
      })),
    [boardData],
  );
  const sourceChart = useMemo(
    () =>
      (boardData?.revenueTrend.bySourceDaily ?? []).map((r) => {
        const row: Record<string, number | string> = { date: r.date.slice(5) };
        for (const [source, fen] of Object.entries(r)) {
          if (source === 'date') continue;
          row[source] = (fen as number) / 100; // 元
        }
        return row;
      }),
    [boardData],
  );

  const topProducts = useMemo(
    () =>
      (boardData?.productRank.items ?? []).map((it) => ({
        name: it.productName,
        qty: it.orderCount,
        revenueYuan: it.revenueFen / 100,
      })),
    [boardData],
  );
  const growthChart = useMemo(
    () =>
      (boardData?.customerGrowth.series ?? []).map((r) => ({
        date: r.date.slice(5),
        contacts: r.contacts,
        users: r.users,
      })),
    [boardData],
  );
  const storeRows = boardData?.storeBreakdown.items ?? [];

  const kpi = boardData?.kpi;
  const repurchaseRate =
    kpi && kpi.repurchaseTotal > 0
      ? `${Math.round((kpi.repurchaseDone / kpi.repurchaseTotal) * 100)}%`
      : '—';

  const healthSummary = (
    storeHealthSummary.data as
      | {
          dataDate?: string;
          summary?: {
            storeCount: number;
            green: number;
            yellow: number;
            red: number;
            avgScore: number | null;
          };
        }
      | undefined
  )?.summary;

  return (
    <div>
      {/* —— 头部：标题 + 时间/门店筛选 + 问一问 —— */}
      <PageHeader
        title="经营看板"
        subtitle="营收 = 已支付订单（KF 会话 / 小程序 / 后台手工 / 门店）；公域 GMV 单列防双计；复购 = 窗口期内任一主体 ≥2 单"
        extra={
          <>
            <Segmented
              value={days}
              onChange={(v) => setDays(v as 7 | 30 | 90)}
              options={[
                { label: '近 7 天', value: 7 },
                { label: '近 30 天', value: 30 },
                { label: '近 90 天', value: 90 },
              ]}
            />
            {canStore && (
              <Select
                showSearch
                allowClear
                style={{ minWidth: 160 }}
                placeholder="按门店筛选"
                value={storeId ?? null}
                onChange={(v: string | null) => setStoreId(v ?? undefined)}
                options={(stores.data?.items ?? []).map((s: LooseValue) => ({
                  value: s.id as string,
                  label: s.name as string,
                }))}
              />
            )}
            {can('agentchat:read') && (
              <Button icon={<QuestionCircleOutlined />} onClick={() => navigate('/agent-chat')}>
                问一问
              </Button>
            )}
            <Button onClick={() => board.refetch()} loading={board.isFetching}>
              刷新
            </Button>
          </>
        }
      />

      {board.isLoading ? (
        <Spin size="large" style={{ display: 'block', margin: '120px auto' }} />
      ) : board.isError || !boardData ? (
        <Empty description="经营数据加载失败，请点击刷新重试" style={{ marginTop: 80 }} />
      ) : (
        <>
          {/* —— KPI 行 —— */}
          <div
            style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 16 }}
          >
            <KpiCard
              title="营收（私域）"
              value={fmtMoneyShort(kpi.revenueFen)}
              sub="KF / 小程序 / 手工 / 门店"
            />
            <KpiCard
              title="公域 GMV（已核销）"
              value={fmtMoneyShort(kpi.externalGmvFen)}
              sub={`${kpi.externalRedeemed} 单 · 独立口径防双计`}
            />
            <KpiCard title="订单量" value={String(kpi.orders)} sub="已支付口径（含 0 元兑换单）" />
            <KpiCard title="客单价" value={fmtMoney(kpi.avgOrderFen)} />
            <KpiCard
              title="复购率（窗口期）"
              value={repurchaseRate}
              sub={`${kpi.repurchaseDone}/${kpi.repurchaseTotal} 位客户复购`}
            />
          </div>

          {/* —— 营收趋势 + 来源构成（Segmented 双视图） —— */}
          <div style={{ marginTop: 16 }}>
            <ChartCard
              title="营收趋势"
              extra={
                <Segmented
                  value={trendView}
                  onChange={(v) => setTrendView(v as 'revenue' | 'bySource')}
                  options={[
                    { label: '趋势', value: 'revenue' },
                    { label: '来源构成', value: 'bySource' },
                  ]}
                />
              }
            >
              {trendView === 'revenue' ? (
                <ResponsiveContainer width="100%" height={280}>
                  <ComposedChart data={trendChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                    <YAxis yAxisId="yuan" tick={{ fontSize: 12 }} />
                    <YAxis
                      yAxisId="orders"
                      orientation="right"
                      tick={{ fontSize: 12 }}
                      allowDecimals={false}
                    />
                    <Tooltip
                      formatter={(value: number | string, name: string) =>
                        name === '营收' ? [`¥${Number(value).toFixed(2)}`, name] : [value, name]
                      }
                    />
                    <Bar
                      yAxisId="yuan"
                      dataKey="revenueYuan"
                      name="营收"
                      fill="#1677ff"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={28}
                    />
                    <Line
                      yAxisId="orders"
                      type="monotone"
                      dataKey="orders"
                      name="订单"
                      stroke="#fa8c16"
                      strokeWidth={2}
                      dot={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              ) : (
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={sourceChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 12 }} />
                    <Tooltip
                      formatter={(value: number | string, name: string) => [
                        `¥${Number(value).toFixed(2)}`,
                        SOURCE_STACK_NAMES[name] ?? name,
                      ]}
                    />
                    <Legend formatter={(v: string) => SOURCE_STACK_NAMES[v] ?? v} />
                    {Object.entries(SOURCE_STACK_COLORS).map(([source, color]) => (
                      <Bar
                        key={source}
                        dataKey={source}
                        stackId="src"
                        name={source}
                        fill={color}
                        maxBarSize={28}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              )}
            </ChartCard>
          </div>

          {/* —— 商品排行 + 客户增长 —— */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 13fr) minmax(0, 11fr)',
              gap: 16,
              marginTop: 16,
            }}
          >
            <ChartCard title="商品销量排行（Top 10，按成交件数）">
              {topProducts.length === 0 ? (
                <Empty description="暂无数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
              ) : (
                <ResponsiveContainer width="100%" height={Math.max(220, topProducts.length * 34)}>
                  <BarChart data={topProducts} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12 }} />
                    <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 12 }} />
                    <Tooltip
                      formatter={(value: number | string, name: string) =>
                        name === '件数' ? [value, name] : [`¥${Number(value).toFixed(2)}`, '营收']
                      }
                    />
                    <Bar
                      dataKey="qty"
                      name="件数"
                      fill="#1677ff"
                      radius={[0, 3, 3, 0]}
                      maxBarSize={18}
                    />
                    <Bar
                      dataKey="revenueYuan"
                      name="营收"
                      fill="#91caff"
                      radius={[0, 3, 3, 0]}
                      maxBarSize={18}
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </ChartCard>
            <ChartCard title="客户增长（新增好友 / 新增会员）">
              <ResponsiveContainer width="100%" height={220}>
                <LineChart data={growthChart}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                  <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Line
                    type="monotone"
                    dataKey="contacts"
                    name="新增好友"
                    stroke="#1677ff"
                    strokeWidth={2}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="users"
                    name="新增会员"
                    stroke="#52c41a"
                    strokeWidth={2}
                    dot={false}
                  />
                  <Legend />
                </LineChart>
              </ResponsiveContainer>
            </ChartCard>
          </div>

          {/* —— 门店健康摘要入口卡（独立大面板已迁至 /store-health） —— */}
          <div style={{ marginTop: 16 }}>
            <Card
              size="small"
              bordered={false}
              title="门店健康度摘要（T+1 日快照）"
              extra={
                <Button type="link" size="small" onClick={() => navigate('/store-health')}>
                  查看完整门店健康度 <RightOutlined />
                </Button>
              }
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 12,
                }}
              >
                <Space size={16} wrap>
                  <Text type="secondary">
                    覆盖门店：<Text strong>{healthSummary?.storeCount ?? '—'}</Text> 家
                  </Text>
                  <Text type="secondary">
                    平均综合分：
                    <Text strong>
                      {healthSummary?.avgScore != null ? healthSummary.avgScore.toFixed(1) : '—'}
                    </Text>
                  </Text>
                  <Tag
                    color="error"
                    style={{ cursor: 'pointer' }}
                    onClick={() => navigate('/store-health?grade=RED')}
                  >
                    红档预警 {healthSummary?.red ?? 0}
                  </Tag>
                  <Tag
                    color="warning"
                    style={{ cursor: 'pointer' }}
                    onClick={() => navigate('/store-health?grade=YELLOW')}
                  >
                    黄档关注 {healthSummary?.yellow ?? 0}
                  </Tag>
                  <Tag
                    color="success"
                    style={{ cursor: 'pointer' }}
                    onClick={() => navigate('/store-health?grade=GREEN')}
                  >
                    绿档健康 {healthSummary?.green ?? 0}
                  </Tag>
                </Space>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  点击红/黄/绿档标签可直接筛选对应门店
                </Text>
              </div>
            </Card>
          </div>

          {/* —— 门店维度 —— */}
          <div style={{ marginTop: 16 }}>
            <ChartCard title="门店营收分解">
              <Table
                dataSource={storeRows}
                rowKey="storeId"
                size="small"
                pagination={false}
                locale={{ emptyText: '窗口期内暂无门店订单' }}
                columns={[
                  { title: '门店', dataIndex: 'storeName', key: 'storeName' },
                  {
                    title: '订单数',
                    dataIndex: 'orderCount',
                    key: 'orderCount',
                    width: 120,
                    align: 'right',
                  },
                  {
                    title: '营收',
                    dataIndex: 'revenueFen',
                    key: 'revenueFen',
                    width: 140,
                    align: 'right',
                    render: (val: number) => fmtMoney(val),
                  },
                  {
                    title: '占比',
                    key: 'share',
                    width: 200,
                    render: (_: unknown, record: { revenueFen: number }) => {
                      const total = storeRows.reduce(
                        (sum: number, r: { revenueFen: number }) => sum + r.revenueFen,
                        0,
                      );
                      const pct = total > 0 ? Math.round((record.revenueFen / total) * 100) : 0;
                      return <Tag color={pct >= 50 ? 'blue' : 'default'}>{pct}%</Tag>;
                    },
                  },
                ]}
              />
            </ChartCard>
          </div>
        </>
      )}
    </div>
  );
}

export default InsightBoardPage;
