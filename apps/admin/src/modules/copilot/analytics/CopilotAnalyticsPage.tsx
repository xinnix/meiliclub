import { Card, Col, Empty, Row, Segmented, Spin, Statistic, Table, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';

const { Title, Text } = Typography;

type RangeDay = 7 | 14 | 30;

/** 策略中文标签（与 dashboard.getStrategyStats 口径一致） */
const STRATEGY_LABELS: Record<string, string> = {
  A_RATIONAL: 'A 理性科普',
  B_EMOTIONAL: 'B 感性逼单',
  C_UPSELL: 'C 搭售升级',
};

const fmtInt = (n: number | null | undefined) => (n == null ? '-' : n.toLocaleString('zh-CN'));
const fmtRate = (n: number | null | undefined) =>
  n == null ? '-' : `${((n ?? 0) * 100).toFixed(1)}%`;

/**
 * 北极星采纳率报表（backlog 缺口包 #4）。
 *
 * 口径（2026-10-24 拍板：动作口径）：
 * - 分母 = SendEvent 动作总数（发送 + 复制事件）。mvp.md 原始公式「(复制+发送)/生成建议总数」
 *   的分母「生成」动作目前不落库，精确口径待生成事件落库后另行切换（见 prd-implementation-status.md）。
 * - 强采纳率 = 发送(adopted=true)/全部动作（与工作台北极星卡同口径）；复制占比 = 复制/全部动作。
 * - 因此 mvp.md 的「≥40%」目标线不适用于本页比率（不同源），仅作方向参考，不画目标线。
 */
export function CopilotAnalyticsPage() {
  const [days, setDays] = useState<RangeDay>(30);
  const trpc = getTrpcClient() as any;

  const report = useQuery({
    queryKey: ['copilotAnalytics', days],
    queryFn: () => trpc.dashboard.getCopilotAnalytics.query({ days }),
    refetchInterval: 60_000,
  });

  const chartData = useMemo(
    () =>
      (report.data?.trend || []).map((d: any) => ({
        day: d.day.slice(5),
        发送: d.sent,
        复制: d.copied,
        强采纳率: Math.round(d.strongRate * 1000) / 10,
      })),
    [report.data],
  );

  const summary = report.data?.summary;
  const activeMembers = report.data?.byMember?.length ?? 0;

  return (
    <div style={{ padding: 24 }}>
      <Title level={4} style={{ margin: 0, marginBottom: 8 }}>
        采纳率报表
      </Title>
      <Text type="secondary">
        口径说明：分母为侧边栏动作总数（发送 + 复制），强采纳 = 企微 sendChatMessage 成功上报，
        复制视为弱采纳。mvp.md 原始口径「(复制+发送)/生成建议总数」待生成动作落库后启用。
      </Text>

      <Spin spinning={report.isLoading}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', margin: '16px 0' }}>
          <Segmented
            options={[
              { label: '7 天', value: 7 },
              { label: '14 天', value: 14 },
              { label: '30 天', value: 30 },
            ]}
            value={days}
            onChange={(v) => setDays(v as RangeDay)}
          />
        </div>

        <Row gutter={16}>
          <Col span={4}>
            <Card size="small">
              <Statistic title="动作总数" value={fmtInt(summary?.actions)} />
            </Card>
          </Col>
          <Col span={4}>
            <Card size="small">
              <Statistic title="发送（强采纳）" value={fmtInt(summary?.sent)} />
            </Card>
          </Col>
          <Col span={4}>
            <Card size="small">
              <Statistic title="复制（弱采纳）" value={fmtInt(summary?.copied)} />
            </Card>
          </Col>
          <Col span={4}>
            <Card size="small">
              <Statistic title="强采纳率" value={fmtRate(summary?.strongRate)} />
            </Card>
          </Col>
          <Col span={4}>
            <Card size="small">
              <Statistic title="复制占比" value={fmtRate(summary?.copyShare)} />
            </Card>
          </Col>
          <Col span={4}>
            <Card size="small">
              <Statistic title="活跃销售" value={fmtInt(activeMembers)} />
            </Card>
          </Col>
        </Row>

        <Card title="动作与强采纳率趋势" style={{ marginTop: 16 }}>
          {chartData.length === 0 ? (
            <Empty description="暂无数据（侧边栏发送/复制上报后逐日累积）" />
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <ComposedChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis dataKey="day" tick={{ fontSize: 12 }} />
                <YAxis yAxisId="count" tick={{ fontSize: 12 }} allowDecimals={false} />
                <YAxis
                  yAxisId="rate"
                  orientation="right"
                  domain={[0, 100]}
                  tick={{ fontSize: 12 }}
                  tickFormatter={(v: number) => `${v}%`}
                />
                <Tooltip />
                <Legend />
                <Bar
                  yAxisId="count"
                  dataKey="发送"
                  stackId="actions"
                  fill="#1677ff"
                  radius={[3, 0, 0, 0]}
                />
                <Bar
                  yAxisId="count"
                  dataKey="复制"
                  stackId="actions"
                  fill="#91caff"
                  radius={[0, 3, 0, 0]}
                />
                <Line
                  yAxisId="rate"
                  type="monotone"
                  dataKey="强采纳率"
                  stroke="#fa8c16"
                  strokeWidth={2}
                  dot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </Card>

        <Card title="按销售细分" style={{ marginTop: 16 }}>
          <Table
            size="small"
            rowKey="memberUserId"
            dataSource={report.data?.byMember || []}
            pagination={false}
            columns={[
              {
                title: '销售',
                dataIndex: 'name',
                render: (v: string, r: any) =>
                  v === r.memberUserId ? <Text type="secondary">{v}（未建档）</Text> : v,
              },
              {
                title: '最近活跃',
                dataIndex: 'lastActiveAt',
                width: 160,
                render: (v: string) => new Date(v).toLocaleString('zh-CN'),
              },
              { title: '动作', dataIndex: 'actions', width: 90, align: 'right', render: fmtInt },
              { title: '发送', dataIndex: 'sent', width: 90, align: 'right', render: fmtInt },
              { title: '复制', dataIndex: 'copied', width: 90, align: 'right', render: fmtInt },
              {
                title: '强采纳率',
                dataIndex: 'strongRate',
                width: 100,
                align: 'right',
                render: fmtRate,
              },
              {
                title: '复制占比',
                dataIndex: 'copyShare',
                width: 100,
                align: 'right',
                render: fmtRate,
              },
            ]}
            locale={{ emptyText: <Empty description="暂无数据" /> }}
          />
        </Card>

        <Card title="按策略细分" style={{ marginTop: 16, marginBottom: 16 }}>
          <Table
            size="small"
            rowKey={(r: any) => r.strategy ?? '_none'}
            dataSource={report.data?.byStrategy || []}
            pagination={false}
            columns={[
              {
                title: '策略',
                dataIndex: 'strategy',
                render: (v: string | null) =>
                  v ? (STRATEGY_LABELS[v] ?? v) : <Text type="secondary">未识别</Text>,
              },
              { title: '动作', dataIndex: 'actions', width: 90, align: 'right', render: fmtInt },
              { title: '发送', dataIndex: 'sent', width: 90, align: 'right', render: fmtInt },
              { title: '复制', dataIndex: 'copied', width: 90, align: 'right', render: fmtInt },
              {
                title: '强采纳率',
                dataIndex: 'strongRate',
                width: 100,
                align: 'right',
                render: fmtRate,
              },
            ]}
            locale={{ emptyText: <Empty description="暂无数据" /> }}
          />
        </Card>
      </Spin>
    </div>
  );
}
