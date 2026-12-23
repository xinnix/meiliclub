import {
  Button,
  Card,
  Col,
  Drawer,
  Descriptions,
  Empty,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Statistic,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { useNavigate } from 'react-router-dom';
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
import { AgentProfileSceneKeySchema, LlmSceneKeyLabels } from '@meiliclub/shared';
import { useIsEmbedded } from '../../../shared/components';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { LlmCallStatusOptions, LlmCallTypeOptions } from '../../../shared/constants/enums';
import type { LooseValue } from '../../../types/api';

const { Title, Text } = Typography;

type RangeDay = 7 | 14 | 30;

/** sceneKey 中文展示单源（shared LlmSceneKeyLabels；含 EMBEDDING 特例 knowledge_embedding） */
const sceneLabel = (v: string): string =>
  LlmSceneKeyLabels[v as keyof typeof LlmSceneKeyLabels] ?? v;

const STATUS_COLOR: Record<string, string> = {
  SUCCESS: 'success',
  ERROR: 'error',
  TIMEOUT: 'warning',
  ABORTED: 'default',
  DEGRADED: 'geekblue',
};

const fmtInt = (n: number | null | undefined) => (n == null ? '-' : n.toLocaleString('zh-CN'));
const fmtCost = (n: number | null | undefined) => (n == null ? '-' : `¥${n.toFixed(4)}`);
const fmtRate = (n: number | null | undefined) =>
  n == null ? '-' : `${((n ?? 0) * 100).toFixed(2)}%`;

function UsageOverview() {
  const [days, setDays] = useState<RangeDay>(7);
  const navigate = useNavigate();
  const trpc = getTrpcClient() as LooseValue;

  const overview = useQuery({
    queryKey: ['llmUsage', 'overview', days],
    queryFn: () => trpc.llmUsage.getOverview.query({ days }),
    refetchInterval: 60_000,
  });

  const chartData = useMemo(
    () =>
      (overview.data?.trend || []).map((d) => ({
        day: d.day.slice(5),
        调用量: d.calls,
        成本: d.cost,
      })),
    [overview.data],
  );

  const totals = overview.data?.totals;

  return (
    <Spin spinning={overview.isLoading}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 16 }}>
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
            <Statistic title="调用量" value={fmtInt(totals?.calls)} />
          </Card>
        </Col>
        <Col span={4}>
          <Card size="small">
            <Statistic title="总成本（元）" value={fmtCost(totals?.cost)} />
          </Card>
        </Col>
        <Col span={4}>
          <Card size="small">
            <Statistic title="输入 tokens" value={fmtInt(totals?.inputTokens)} />
          </Card>
        </Col>
        <Col span={4}>
          <Card size="small">
            <Statistic title="输出 tokens" value={fmtInt(totals?.outputTokens)} />
          </Card>
        </Col>
        <Col span={4}>
          <Card size="small">
            <Statistic
              title="失败率"
              value={fmtRate(totals?.errorRate)}
              valueStyle={totals?.errorRate > 0.05 ? { color: '#cf1322' } : undefined}
            />
          </Card>
        </Col>
        <Col span={4}>
          <Card size="small">
            <Statistic title="P95 延迟" value={fmtInt(totals?.latencyP95)} suffix="ms" />
          </Card>
        </Col>
      </Row>

      <Card title="调用量与成本趋势" style={{ marginTop: 16 }}>
        {chartData.length === 0 ? (
          <Empty description="暂无数据（埋点上线后逐日累积）" />
        ) : (
          <ResponsiveContainer width="100%" height={260}>
            <ComposedChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
              <XAxis dataKey="day" tick={{ fontSize: 12 }} />
              <YAxis yAxisId="calls" tick={{ fontSize: 12 }} allowDecimals={false} />
              <YAxis
                yAxisId="cost"
                orientation="right"
                tick={{ fontSize: 12 }}
                tickFormatter={(v: number) => `¥${v.toFixed(2)}`}
              />
              <Tooltip />
              <Legend />
              <Bar yAxisId="calls" dataKey="调用量" fill="#1677ff" radius={[3, 3, 0, 0]} />
              <Line
                yAxisId="cost"
                type="monotone"
                dataKey="成本"
                stroke="#fa8c16"
                strokeWidth={2}
                dot={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </Card>

      <Card title="场景维度（行内「去调优」直达对应 Agent 配置）" style={{ marginTop: 16 }}>
        <Table
          size="small"
          rowKey="sceneKey"
          dataSource={overview.data?.byScene || []}
          pagination={false}
          columns={[
            {
              title: '场景',
              dataIndex: 'sceneKey',
              render: (v: string | null) =>
                v ? sceneLabel(v) : <Text type="secondary">(未归因 / 内部分类)</Text>,
            },
            { title: '调用量', dataIndex: 'calls', width: 90, align: 'right', render: fmtInt },
            { title: '成本', dataIndex: 'cost', width: 110, align: 'right', render: fmtCost },
            {
              title: '输入 tokens',
              dataIndex: 'inputTokens',
              width: 110,
              align: 'right',
              render: fmtInt,
            },
            {
              title: '输出 tokens',
              dataIndex: 'outputTokens',
              width: 110,
              align: 'right',
              render: fmtInt,
            },
            {
              title: '失败率',
              width: 90,
              align: 'right',
              render: (_: LooseValue, r: LooseValue) =>
                fmtRate(r.calls ? r.errorCalls / r.calls : 0),
            },
            {
              title: '降级率',
              width: 90,
              align: 'right',
              render: (_: LooseValue, r: LooseValue) =>
                fmtRate(r.calls ? r.degradedCalls / r.calls : 0),
            },
            {
              title: '平均延迟',
              dataIndex: 'latencyAvg',
              width: 100,
              align: 'right',
              render: (v: number | null) => (v == null ? '-' : `${fmtInt(v)} ms`),
            },
            {
              title: '操作',
              width: 90,
              render: (_: LooseValue, r: LooseValue) => {
                if (!r.sceneKey) return null;
                // embedding 无 AgentProfile 配置面，调优入口在平台参数 AI 组
                if (r.sceneKey === 'knowledge_embedding') {
                  return (
                    <Button type="link" size="small" onClick={() => navigate('/settings/ai')}>
                      去配置
                    </Button>
                  );
                }
                return (
                  <Button
                    type="link"
                    size="small"
                    onClick={() => navigate(`/agent-profiles?sceneKey=${r.sceneKey}`)}
                  >
                    去调优
                  </Button>
                );
              },
            },
          ]}
          locale={{ emptyText: <Empty description="暂无数据" /> }}
        />
      </Card>

      <Card title="模型维度" style={{ marginTop: 16, marginBottom: 16 }}>
        <Table
          size="small"
          rowKey="model"
          dataSource={overview.data?.byModel || []}
          pagination={false}
          columns={[
            { title: '模型', dataIndex: 'model' },
            { title: '调用量', dataIndex: 'calls', width: 90, align: 'right', render: fmtInt },
            { title: '成本', dataIndex: 'cost', width: 110, align: 'right', render: fmtCost },
            {
              title: '输入 tokens',
              dataIndex: 'inputTokens',
              width: 110,
              align: 'right',
              render: fmtInt,
            },
            {
              title: '输出 tokens',
              dataIndex: 'outputTokens',
              width: 110,
              align: 'right',
              render: fmtInt,
            },
            {
              title: '平均延迟',
              dataIndex: 'latencyAvg',
              width: 100,
              align: 'right',
              render: (v: number | null) => (v == null ? '-' : `${fmtInt(v)} ms`),
            },
          ]}
          locale={{ emptyText: <Empty description="暂无数据" /> }}
        />
      </Card>
    </Spin>
  );
}

type LogRow = {
  id: string;
  traceId: string;
  sceneKey: string | null;
  callType: string;
  model: string;
  status: string;
  inputTokens: number | null;
  outputTokens: number | null;
  promptChars: number | null;
  completionChars: number | null;
  latencyMs: number | null;
  errorClass: string | null;
  errorMsg: string | null;
  temperature: number | null;
  maxTokens: number | null;
  thinkingEnabled: boolean | null;
  turns: number | null;
  refType: string | null;
  refId: string | null;
  day: string;
  props: Record<string, unknown> | null;
  createdAt: string;
};

function UsageLogs() {
  const trpc = getTrpcClient() as LooseValue;
  const [filters, setFilters] = useState<{ sceneKey?: string; status?: string; model?: string }>(
    {},
  );
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [detail, setDetail] = useState<LogRow | null>(null);

  const logs = useQuery({
    queryKey: ['llmUsage', 'logs', filters, page, pageSize],
    queryFn: () => trpc.llmUsage.getLogs.query({ ...filters, page, pageSize }),
    placeholderData: (prev) => prev,
  });

  const sceneOptions = useMemo(
    () =>
      // 枚举场景 + EMBEDDING 特例（不在 AgentProfileSceneKeySchema 内）
      [...AgentProfileSceneKeySchema.options, 'knowledge_embedding' as const].map((value) => ({
        value,
        label: sceneLabel(value),
      })),
    [],
  );
  const modelOptions = useMemo(() => {
    const models = new Set<string>((logs.data?.items || []).map((r: LogRow) => r.model));
    return [...models].map((m) => ({ value: m, label: m }));
  }, [logs.data]);

  return (
    <>
      <Space style={{ marginBottom: 16 }} wrap>
        <Select
          allowClear
          placeholder="场景"
          style={{ width: 220 }}
          options={sceneOptions}
          value={filters.sceneKey}
          onChange={(v) => {
            setFilters((f) => ({ ...f, sceneKey: v }));
            setPage(1);
          }}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 120 }}
          options={LlmCallStatusOptions.map((o) => ({ value: o.value, label: o.label }))}
          value={filters.status}
          onChange={(v) => {
            setFilters((f) => ({ ...f, status: v }));
            setPage(1);
          }}
        />
        <Select
          allowClear
          showSearch
          placeholder="模型"
          style={{ width: 200 }}
          options={modelOptions}
          value={filters.model}
          onChange={(v) => {
            setFilters((f) => ({ ...f, model: v }));
            setPage(1);
          }}
        />
      </Space>

      <Table<LogRow>
        size="small"
        rowKey="id"
        loading={logs.isLoading}
        dataSource={logs.data?.items || []}
        pagination={{
          current: page,
          pageSize,
          total: logs.data?.total ?? 0,
          showSizeChanger: true,
          onChange: (p, ps) => {
            setPage(p);
            setPageSize(ps);
          },
          showTotal: (t) => `共 ${t} 条`,
        }}
        columns={[
          {
            title: '时间',
            dataIndex: 'createdAt',
            width: 150,
            render: (v: string) => new Date(v).toLocaleString('zh-CN'),
          },
          {
            title: '场景',
            dataIndex: 'sceneKey',
            width: 150,
            render: (v: string | null) => (v ? sceneLabel(v) : '-'),
          },
          {
            title: '类型',
            dataIndex: 'callType',
            width: 90,
            render: (v: string) => LlmCallTypeOptions.find((o) => o.value === v)?.label ?? v,
          },
          { title: '模型', dataIndex: 'model', width: 140, ellipsis: true },
          {
            title: '状态',
            dataIndex: 'status',
            width: 80,
            render: (v: string) => (
              <Tag color={STATUS_COLOR[v] ?? 'default'}>
                {LlmCallStatusOptions.find((o) => o.value === v)?.label ?? v}
              </Tag>
            ),
          },
          {
            title: 'tokens（入/出）',
            width: 130,
            align: 'right',
            render: (_: LooseValue, r: LogRow) =>
              `${fmtInt(r.inputTokens)} / ${fmtInt(r.outputTokens)}`,
          },
          {
            title: '延迟',
            dataIndex: 'latencyMs',
            width: 90,
            align: 'right',
            render: (v: number | null) => (v == null ? '-' : `${fmtInt(v)} ms`),
          },
          {
            title: '轮次',
            dataIndex: 'turns',
            width: 60,
            align: 'right',
            render: (v: number | null) => v ?? '-',
          },
          {
            title: '错误摘要',
            dataIndex: 'errorMsg',
            ellipsis: true,
            render: (v: string | null) => (v ? <Text type="danger">{v}</Text> : '-'),
          },
          {
            title: '操作',
            width: 70,
            render: (_: LooseValue, r: LogRow) => (
              <Button type="link" size="small" onClick={() => setDetail(r)}>
                详情
              </Button>
            ),
          },
        ]}
        locale={{ emptyText: <Empty description="暂无调用记录" /> }}
      />

      <Drawer
        title="调用详情"
        width={560}
        open={!!detail}
        onClose={() => setDetail(null)}
        destroyOnClose
      >
        {detail && (
          <>
            <Descriptions
              size="small"
              column={2}
              bordered
              items={[
                {
                  key: 'time',
                  label: '时间',
                  children: new Date(detail.createdAt).toLocaleString('zh-CN'),
                },
                {
                  key: 'scene',
                  label: '场景',
                  children: detail.sceneKey ? sceneLabel(detail.sceneKey) : '-',
                },
                {
                  key: 'type',
                  label: '类型',
                  children:
                    LlmCallTypeOptions.find((o) => o.value === detail.callType)?.label ??
                    detail.callType,
                },
                {
                  key: 'status',
                  label: '状态',
                  children: <Tag color={STATUS_COLOR[detail.status]}>{detail.status}</Tag>,
                },
                { key: 'model', label: '模型', children: detail.model, span: 2 },
                {
                  key: 'tokens',
                  label: 'tokens（入/出）',
                  children: `${fmtInt(detail.inputTokens)} / ${fmtInt(detail.outputTokens)}`,
                },
                {
                  key: 'latency',
                  label: '延迟',
                  children: detail.latencyMs == null ? '-' : `${fmtInt(detail.latencyMs)} ms`,
                },
                {
                  key: 'chars',
                  label: 'chars（入/出）',
                  children: `${fmtInt(detail.promptChars)} / ${fmtInt(detail.completionChars)}`,
                },
                { key: 'temp', label: '温度', children: detail.temperature ?? '-' },
                { key: 'maxTokens', label: 'maxTokens', children: detail.maxTokens ?? '-' },
                {
                  key: 'thinking',
                  label: 'thinking',
                  children:
                    detail.thinkingEnabled == null ? '-' : detail.thinkingEnabled ? '开' : '关',
                },
                { key: 'turns', label: '轮次', children: detail.turns ?? '-' },
                {
                  key: 'errorClass',
                  label: '错误分类',
                  children: detail.errorClass ?? '-',
                  span: 2,
                },
                { key: 'errorMsg', label: '错误摘要', children: detail.errorMsg ?? '-', span: 2 },
                {
                  key: 'ref',
                  label: '业务引用',
                  children: detail.refType ? `${detail.refType}:${detail.refId}` : '-',
                },
                {
                  key: 'trace',
                  label: 'traceId',
                  span: 2,
                  children: <Text copyable>{detail.traceId}</Text>,
                },
              ]}
            />
            {detail.props && Object.keys(detail.props).length > 0 && (
              <Card size="small" title="场景附加信息" style={{ marginTop: 16 }}>
                <pre style={{ margin: 0, fontSize: 12, whiteSpace: 'pre-wrap' }}>
                  {JSON.stringify(detail.props, null, 2)}
                </pre>
              </Card>
            )}
          </>
        )}
      </Drawer>
    </>
  );
}

export function LlmUsagePage() {
  const embedded = useIsEmbedded();
  return (
    <div style={{ padding: embedded ? 0 : 24 }}>
      {!embedded && (
        <Title level={4} style={{ margin: 0, marginBottom: 16 }}>
          AI 用量
        </Title>
      )}
      <Tabs
        defaultActiveKey="overview"
        items={[
          { key: 'overview', label: '总览', children: <UsageOverview /> },
          { key: 'logs', label: '调用明细', children: <UsageLogs /> },
        ]}
      />
    </div>
  );
}
