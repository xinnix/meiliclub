import {
  Card,
  Col,
  Empty,
  Row,
  Segmented,
  Spin,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

const { Title, Text, Paragraph } = Typography;

type RangeDay = 7 | 14 | 30;

/** AI 话术风格标签（COPILOT 来源子维度，仅风格细分表使用） */
const STRATEGY_LABELS: Record<string, string> = {
  A_RATIONAL: 'A 理性科普',
  B_EMOTIONAL: 'B 感性逼单',
  C_UPSELL: 'C 搭售升级',
  AUTO: '自动(AI 自定)',
};

/** 来源维度标签与配色（2026-10-29 两 Tab 改版后的看板主维度） */
const SOURCE_META: Record<string, { label: string; color: string }> = {
  COPILOT: { label: 'AI 话术', color: 'blue' },
  TASK: { label: '任务跟进', color: 'purple' },
  PRODUCT_CARD: { label: '产品卡片', color: 'cyan' },
  COUPON_CARD: { label: '兑换卡', color: 'orange' },
};
const sourceLabel = (s: string | null) => (s ? (SOURCE_META[s]?.label ?? s) : '改版前（未分类）');

const fmtInt = (n: number | null | undefined) => (n == null ? '-' : n.toLocaleString('zh-CN'));
const fmtRate = (n: number | null | undefined) =>
  n == null ? '-' : `${((n ?? 0) * 100).toFixed(1)}%`;

interface SendEventRecord {
  id: string;
  source: string | null;
  strategy: string | null;
  msgType: string;
  adopted: boolean;
  contentSnapshot?: string | null;
  memberUserId: string;
  sentAt: string;
}

/**
 * 采纳率报表（北极星，/copilot「采纳率」页签内容）。
 *
 * 口径（2026-10-29 拍板：来源分层；2026-11-02 增精确口径并列观察）：
 * - 话术采纳率（北极星）=（AI 话术+任务跟进的发送）/（两者动作总数），PRD「≥40%」目标线适用；
 * - 精确采纳率（观察口径，未切北极星）=（话术发送）/（话术生成数，msgType='generated'
 *   生成事件）——PRD 北极星原始定义「生成话术被销售实际发送的比例」，待观察后拍板是否切换；
 * - 总体采纳率 = 全来源发送 / 全部动作（含卡片，大盘观察）；
 * - 卡片（产品/兑换卡）只有发送路径，cardSent 只看量不展示比率（动作口径下恒 100%，属口径陷阱）。
 */
export function CopilotAnalyticsPage() {
  const [days, setDays] = useState<RangeDay>(30);
  const trpc = getTrpcClient() as LooseValue;

  const report = useQuery({
    queryKey: ['copilotAnalytics', days],
    queryFn: () => trpc.dashboard.getCopilotAnalytics.query({ days }),
    refetchInterval: 60_000,
  });

  const events = useQuery({
    queryKey: ['sendEvents'],
    queryFn: () => trpc.dashboard.listSendEvents.query({ pageSize: 50 }),
  });

  const chartData = useMemo(
    () =>
      (report.data?.trend || []).map((d) => ({
        day: d.day.slice(5),
        生成: d.generated,
        发送: d.sent,
        复制: d.copied,
        精确采纳率: Math.round(d.textPreciseRate * 1000) / 10,
        话术采纳率: Math.round(d.textStrongRate * 1000) / 10,
        总体采纳率: Math.round(d.strongRate * 1000) / 10,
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
        口径说明：话术采纳率（北极星）=（AI 话术 + 任务跟进的发送）/ 两者动作总数，目标 ≥40%；
        精确采纳率（观察口径，未切北极星）= 话术发送 / 话术生成数（2026-11-02
        生成事件已落库，观察后拍板是否切换）；
        总体采纳率含卡片动作；卡片只有发送路径，只看量不计算比率。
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
          <Col span={3}>
            <Card size="small">
              <Statistic
                title={
                  <Tooltip title="（AI 话术 + 任务跟进的发送）/ 两者动作总数，PRD 北极星现行口径">
                    <span>话术采纳率（北极星）</span>
                  </Tooltip>
                }
                value={fmtRate(summary?.textStrongRate)}
                suffix={
                  <Tag color={summary && summary.textStrongRate >= 0.4 ? 'green' : 'orange'}>
                    目标 ≥40%
                  </Tag>
                }
              />
            </Card>
          </Col>
          <Col span={3}>
            <Card size="small">
              <Statistic
                title={
                  <Tooltip title="话术发送 / 话术生成数（生成事件落库后新增的观察口径，PRD 北极星原始定义；观察后再拍板是否切换）">
                    <span>精确采纳率（观察）</span>
                  </Tooltip>
                }
                value={fmtRate(summary?.textPreciseRate)}
              />
            </Card>
          </Col>
          <Col span={3}>
            <Card size="small">
              <Statistic title="总体采纳率" value={fmtRate(summary?.strongRate)} />
            </Card>
          </Col>
          <Col span={3}>
            <Card size="small">
              <Statistic title="话术动作" value={fmtInt(summary?.textActions)} />
            </Card>
          </Col>
          <Col span={3}>
            <Card size="small">
              <Statistic title="话术生成" value={fmtInt(summary?.generated)} />
            </Card>
          </Col>
          <Col span={3}>
            <Card size="small">
              <Statistic title="卡片发送" value={fmtInt(summary?.cardSent)} />
            </Card>
          </Col>
          <Col span={3}>
            <Card size="small">
              <Statistic title="复制占比" value={fmtRate(summary?.copyShare)} />
            </Card>
          </Col>
          <Col span={3}>
            <Card size="small">
              <Statistic title="活跃销售" value={fmtInt(activeMembers)} />
            </Card>
          </Col>
        </Row>

        <Card title="生成、动作与采纳率趋势" style={{ marginTop: 16 }}>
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
                <RTooltip />
                <Legend />
                <Bar
                  yAxisId="count"
                  dataKey="生成"
                  stackId="generated"
                  fill="#722ed1"
                  radius={[3, 0, 0, 0]}
                />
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
                  dataKey="话术采纳率"
                  stroke="#fa8c16"
                  strokeWidth={2}
                  dot={false}
                />
                <Line
                  yAxisId="rate"
                  type="monotone"
                  dataKey="精确采纳率"
                  stroke="#52c41a"
                  strokeWidth={2}
                  dot={false}
                />
                <Line
                  yAxisId="rate"
                  type="monotone"
                  dataKey="总体采纳率"
                  stroke="#fa8c16"
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                  dot={false}
                  legendType="plainline"
                />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </Card>

        <Card title="按来源细分" style={{ marginTop: 16 }}>
          <Table
            size="small"
            rowKey={(r) => r.source ?? '_none'}
            dataSource={report.data?.bySource || []}
            pagination={false}
            columns={[
              {
                title: '来源',
                dataIndex: 'source',
                render: (v: string | null) => {
                  const meta = v ? SOURCE_META[v] : undefined;
                  return meta ? (
                    <Tag color={meta.color}>{meta.label}</Tag>
                  ) : (
                    <Text type="secondary">{sourceLabel(v)}</Text>
                  );
                },
              },
              { title: '动作', dataIndex: 'actions', width: 90, align: 'right', render: fmtInt },
              { title: '发送', dataIndex: 'sent', width: 90, align: 'right', render: fmtInt },
              { title: '复制', dataIndex: 'copied', width: 90, align: 'right', render: fmtInt },
              {
                title: '采纳率',
                dataIndex: 'strongRate',
                width: 100,
                align: 'right',
                render: (v: number, r: LooseValue) =>
                  r.source === 'PRODUCT_CARD' || r.source === 'COUPON_CARD' ? (
                    <Tooltip title="卡片只有发送动作，比率恒为 100%，不作评估">
                      <Text type="secondary">—</Text>
                    </Tooltip>
                  ) : (
                    fmtRate(v)
                  ),
              },
            ]}
            locale={{ emptyText: <Empty description="暂无数据" /> }}
          />
        </Card>

        <Card title="AI 话术风格细分（仅 AI 话术来源）" style={{ marginTop: 16 }}>
          <Table
            size="small"
            rowKey={(r: LooseValue) => r.strategy ?? '_none'}
            dataSource={report.data?.byCopilotStyle || []}
            pagination={false}
            columns={[
              {
                title: '风格',
                dataIndex: 'strategy',
                render: (v: string | null) =>
                  v ? (STRATEGY_LABELS[v] ?? v) : <Text type="secondary">未识别</Text>,
              },
              { title: '动作', dataIndex: 'actions', width: 90, align: 'right', render: fmtInt },
              { title: '发送', dataIndex: 'sent', width: 90, align: 'right', render: fmtInt },
              { title: '复制', dataIndex: 'copied', width: 90, align: 'right', render: fmtInt },
              {
                title: '采纳率',
                dataIndex: 'strongRate',
                width: 100,
                align: 'right',
                render: fmtRate,
              },
            ]}
            locale={{ emptyText: <Empty description="暂无数据" /> }}
          />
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
                render: (v: string, r: LooseValue) =>
                  v === r.memberUserId ? <Text type="secondary">{v}（未建档）</Text> : v,
              },
              {
                title: '最近活跃',
                dataIndex: 'lastActiveAt',
                width: 160,
                render: (v: string) => new Date(v).toLocaleString('zh-CN'),
              },
              { title: '动作', dataIndex: 'actions', width: 80, align: 'right', render: fmtInt },
              {
                title: '生成',
                dataIndex: 'generated',
                width: 80,
                align: 'right',
                render: fmtInt,
              },
              {
                title: '话术发送',
                dataIndex: 'textSent',
                width: 90,
                align: 'right',
                render: fmtInt,
              },
              { title: '复制', dataIndex: 'copied', width: 80, align: 'right', render: fmtInt },
              {
                title: '卡片发送',
                dataIndex: 'cardSent',
                width: 90,
                align: 'right',
                render: fmtInt,
              },
              {
                title: '话术采纳率',
                dataIndex: 'textStrongRate',
                width: 100,
                align: 'right',
                render: fmtRate,
              },
              {
                title: '精确采纳率',
                dataIndex: 'textPreciseRate',
                width: 100,
                align: 'right',
                render: fmtRate,
              },
            ]}
            locale={{ emptyText: <Empty description="暂无数据" /> }}
          />
        </Card>

        <Card
          title={`最近发送（${events.data?.total ?? 0} 条累计）`}
          style={{ marginTop: 16, marginBottom: 16 }}
        >
          <Table<SendEventRecord>
            size="small"
            rowKey="id"
            dataSource={events.data?.items || []}
            loading={events.isLoading}
            pagination={{ pageSize: 10, showTotal: (total) => `共 ${total} 条` }}
            columns={[
              {
                title: '时间',
                dataIndex: 'sentAt',
                width: 160,
                render: (v: string) => new Date(v).toLocaleString('zh-CN'),
              },
              {
                title: '来源',
                dataIndex: 'source',
                width: 110,
                render: (v: string | null) => {
                  const meta = v ? SOURCE_META[v] : undefined;
                  return meta ? (
                    <Tag color={meta.color}>{meta.label}</Tag>
                  ) : (
                    <Text type="secondary">—</Text>
                  );
                },
              },
              {
                title: '策略',
                dataIndex: 'strategy',
                width: 110,
                render: (v: string | null) =>
                  v ? (STRATEGY_LABELS[v] ?? v) : <Text type="secondary">—</Text>,
              },
              {
                title: '类型',
                dataIndex: 'msgType',
                width: 90,
                render: (v: string) =>
                  v === 'miniprogram' ? '小程序卡片' : v === 'generated' ? '生成事件' : '文本',
              },
              {
                title: '采纳',
                dataIndex: 'adopted',
                width: 80,
                render: (v: boolean, r: SendEventRecord) =>
                  r.msgType === 'generated' ? (
                    <Text type="secondary">—</Text>
                  ) : v ? (
                    <Tag color="success">已发送</Tag>
                  ) : (
                    <Tag color="default">仅复制</Tag>
                  ),
              },
              {
                title: '快照',
                dataIndex: 'contentSnapshot',
                render: (v: string | null) =>
                  v ? (
                    <Paragraph
                      ellipsis={{ rows: 2, expandable: true, symbol: '展开' }}
                      style={{ marginBottom: 0 }}
                    >
                      {v}
                    </Paragraph>
                  ) : (
                    '-'
                  ),
              },
            ]}
            locale={{ emptyText: <Empty description="暂无数据" /> }}
          />
        </Card>
      </Spin>
    </div>
  );
}
