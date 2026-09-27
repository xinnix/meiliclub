import { Card, Space, Statistic, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useTrpcQuery } from '../../../shared/hooks/useTrpcQuery';

interface StrategyStat {
  key: string;
  label: string;
  sent: number;
  adopted: number;
  rate: number;
}

interface SendEventRecord {
  id: string;
  strategy: string | null;
  msgType: string;
  adopted: boolean;
  contentSnapshot?: string | null;
  memberUserId: string;
  sentAt: string;
}

const STRATEGY_TAG: Record<string, { label: string; color: string }> = {
  A_RATIONAL: { label: 'A 理性科普', color: 'blue' },
  B_EMOTIONAL: { label: 'B 感性逼单', color: 'purple' },
  C_UPSELL: { label: 'C 搭售升级', color: 'cyan' },
};

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

/**
 * 推荐话术：侧边栏 AI Copilot 三策略效果看板
 * 采纳口径 = 强采纳（企微 sendChatMessage 成功上报），与工作台北极星一致
 */
export function CopilotPage() {
  const statsQuery = useTrpcQuery<{
    summary: { sent: number; adopted: number; rate: number };
    strategies: StrategyStat[];
  }>('dashboard.getStrategyStats');

  const eventsQuery = useTrpcQuery<{ items: SendEventRecord[]; total: number }>(
    'dashboard.listSendEvents',
    { pageSize: 50 },
  );

  const strategyColumns: ColumnsType<StrategyStat> = [
    {
      title: '策略',
      dataIndex: 'key',
      width: 160,
      render: (key: string, record) => (
        <Tag color={STRATEGY_TAG[key]?.color ?? 'default'}>{record.label}</Tag>
      ),
    },
    { title: '30 日发送', dataIndex: 'sent', width: 110 },
    { title: '30 日采纳', dataIndex: 'adopted', width: 110 },
    {
      title: '采纳率',
      dataIndex: 'rate',
      width: 110,
      render: (v: number) => (v > 0 ? pct(v) : '-'),
    },
  ];

  const eventColumns: ColumnsType<SendEventRecord> = [
    {
      title: '时间',
      dataIndex: 'sentAt',
      width: 160,
      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
    },
    {
      title: '策略',
      dataIndex: 'strategy',
      width: 130,
      render: (v: string | null) =>
        v ? (
          <Tag color={STRATEGY_TAG[v]?.color ?? 'default'}>{STRATEGY_TAG[v]?.label ?? v}</Tag>
        ) : (
          '-'
        ),
    },
    {
      title: '类型',
      dataIndex: 'msgType',
      width: 90,
      render: (v: string) => (v === 'miniprogram' ? '小程序卡片' : '文本'),
    },
    {
      title: '采纳',
      dataIndex: 'adopted',
      width: 80,
      render: (v: boolean) =>
        v ? <Tag color="success">已发送</Tag> : <Tag color="default">仅复制</Tag>,
    },
    {
      title: '话术快照',
      dataIndex: 'contentSnapshot',
      render: (v: string | null) =>
        v ? (
          <Typography.Paragraph
            ellipsis={{ rows: 2, expandable: true, symbol: '展开' }}
            style={{ marginBottom: 0 }}
          >
            {v}
          </Typography.Paragraph>
        ) : (
          '-'
        ),
    },
  ];

  const summary = statsQuery.data?.summary;

  return (
    <div id="copilot-page">
      <h1 style={{ margin: '0 0 8px 0', fontSize: 24, fontWeight: 'bold' }}>推荐话术</h1>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 16 }}>
        侧边栏 AI Copilot 三策略效果与最近发送（滚动 30 日，强采纳口径）
      </Typography.Paragraph>
      <Card style={{ marginBottom: 16 }}>
        <Space size={48}>
          <Statistic title="30 日发送" value={summary?.sent ?? 0} loading={statsQuery.isLoading} />
          <Statistic
            title="30 日采纳"
            value={summary?.adopted ?? 0}
            loading={statsQuery.isLoading}
          />
          <Statistic
            title="采纳率"
            value={summary ? pct(summary.rate) : '-'}
            loading={statsQuery.isLoading}
          />
        </Space>
      </Card>

      <Card title="策略效果" style={{ marginBottom: 16 }}>
        <Table<StrategyStat>
          rowKey="key"
          columns={strategyColumns}
          dataSource={statsQuery.data?.strategies ?? []}
          loading={statsQuery.isLoading}
          pagination={false}
          size="small"
        />
      </Card>

      <Card title={`最近发送（${eventsQuery.data?.total ?? 0} 条累计）`}>
        <Table<SendEventRecord>
          rowKey="id"
          columns={eventColumns}
          dataSource={eventsQuery.data?.items ?? []}
          loading={eventsQuery.isLoading}
          pagination={{ pageSize: 10, showTotal: (total) => `共 ${total} 条` }}
          size="small"
        />
      </Card>
    </div>
  );
}
