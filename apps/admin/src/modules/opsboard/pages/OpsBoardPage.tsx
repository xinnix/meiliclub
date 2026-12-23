import { useMemo, useState } from 'react';
import { Card, Typography, Button, Spin, Empty, Segmented, Tag, List } from 'antd';
import { ReloadOutlined, RightOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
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
import { useAuth } from '../../../shared/auth';
import type { LooseValue } from '../../../types/api';

const { Text } = Typography;

/**
 * AI 效率看板（原「运营看板」，2026-11-19 受众再校准）。
 *
 * 定位：管 AI 的人看「AI 干得好不好」，每卡直达下钻——
 * 采纳率 → /copilot 报表、用量成本 → /llm-usage、失败 → /agent-runs；
 * 待办摘除：执行视图（今日待办）回工作台 /dashboard 独占，本页只留观察指标。
 * 数据源 dashboard.getOpsBoard（一次返回）：
 * - copilot：北极星卡与工作台原 CopilotCard 同源（computeCopilotAnalytics，30 日固定）
 * - llm：AI 用量成本（computeLlmUsageOverview，与 /llm-usage 同源；opsboard:read 含成本可见性——设计如此）
 * - runs：近 24h AgentRun 状态分布 + 最近失败 5 条
 */

// —— 采纳来源四类（与工作台原 CopilotCard 配色一致，cyan 对比度 WARN 以直接文字标注补偿） ——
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
const ADOPTION_TARGET = 0.4;

interface CopilotReport {
  summary: {
    textStrongRate: number;
    textSent: number;
    textActions: number;
    cardSent: number;
  };
  bySource: { source: string | null; sent: number }[];
}

interface LlmUsage {
  totals: {
    calls: number;
    errorCalls: number;
    degradedCalls: number;
    errorRate: number;
    inputTokens: number;
    outputTokens: number;
    cost: number;
    latencyP50: number | null;
    latencyP95: number | null;
  };
  trend: { day: string; calls: number; errorCalls: number; cost: number }[];
  byScene: { sceneKey: string | null; calls: number; cost: number }[];
  byModel: { model: string; calls: number; cost: number }[];
}

interface OpsBoard {
  copilot: CopilotReport;
  llm: LlmUsage;
  runs: {
    last24h: { RUNNING: number; SUCCEEDED: number; FAILED: number };
    recentFailed: { id: string; action: string; startedAt: string; error: string | null }[];
  };
}

// ============ 北极星卡（自工作台迁入：大数字 = 话术采纳率，卡片不计入分母） ============

function CopilotCard({ report }: { report: CopilotReport | undefined }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isSuper = user?.roles?.some((r) => r?.slug === 'super_admin') ?? false;
  const canCopilotReport = isSuper || (user?.permissions ?? []).includes('copilot:read');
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
    <Card
      title="AI Copilot 表现"
      bordered={false}
      extra={
        canCopilotReport ? (
          <a onClick={() => navigate('/copilot')}>
            查看报表 <RightOutlined style={{ fontSize: 11 }} />
          </a>
        ) : undefined
      }
    >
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
            <div style={{ display: 'flex', gap: 2, height: 8, marginTop: 8 }}>
              {segs.map((x) => (
                <div
                  key={x.key}
                  style={{
                    flex: x.count,
                    background: x.color,
                    borderRadius: 2,
                    minWidth: 8,
                  }}
                />
              ))}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', marginTop: 8 }}>
              {sources.map((x) => (
                <span key={x.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 2,
                      background: x.count > 0 ? x.color : '#d9d9d9',
                    }}
                  />
                  <Text style={{ fontSize: 12 }}>{x.label}</Text>
                  <Text
                    type="secondary"
                    style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}
                  >
                    {x.count}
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

// ============ AI 用量成本卡 ============

function LlmUsageCard({ llm, days }: { llm: LlmUsage | undefined; days: number }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isSuper = user?.roles?.some((r) => r?.slug === 'super_admin') ?? false;
  const canLlmUsage = isSuper || (user?.permissions ?? []).includes('llmusage:read');
  const t = llm?.totals;
  const trendChart = useMemo(
    () => (llm?.trend ?? []).map((p) => ({ day: p.day.slice(5), calls: p.calls, cost: p.cost })),
    [llm],
  );

  return (
    <Card
      title="AI 用量与成本"
      bordered={false}
      extra={
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            近 {days} 天 · 成本按 token 单价核算
          </Text>
          {canLlmUsage && (
            <a onClick={() => navigate('/llm-usage')}>
              用量明细 <RightOutlined style={{ fontSize: 11 }} />
            </a>
          )}
        </div>
      }
    >
      {!llm ? (
        <Empty description="暂无调用数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
      ) : (
        <>
          <div style={{ display: 'flex', gap: 32, flexWrap: 'wrap' }}>
            <div>
              <Text type="secondary" style={{ fontSize: 13 }}>
                总成本
              </Text>
              <div style={{ fontSize: 24, fontWeight: 600, lineHeight: '34px' }}>
                ¥{t?.cost.toFixed(2)}
              </div>
            </div>
            <div>
              <Text type="secondary" style={{ fontSize: 13 }}>
                调用量
              </Text>
              <div style={{ fontSize: 24, fontWeight: 600, lineHeight: '34px' }}>
                {t?.calls.toLocaleString()}
              </div>
            </div>
            <div>
              <Text type="secondary" style={{ fontSize: 13 }}>
                错误率
              </Text>
              <div style={{ fontSize: 24, fontWeight: 600, lineHeight: '34px' }}>
                {t ? `${Math.round(t.errorRate * 100)}%` : '—'}
              </div>
            </div>
            <div>
              <Text type="secondary" style={{ fontSize: 13 }}>
                P95 延迟
              </Text>
              <div style={{ fontSize: 24, fontWeight: 600, lineHeight: '34px' }}>
                {t?.latencyP95 !== null && t?.latencyP95 !== undefined ? `${t.latencyP95}ms` : '—'}
              </div>
            </div>
          </div>
          <ResponsiveContainer width="100%" height={220}>
            <ComposedChart data={trendChart} style={{ marginTop: 16 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
              <XAxis dataKey="day" tick={{ fontSize: 12 }} />
              <YAxis yAxisId="calls" tick={{ fontSize: 12 }} allowDecimals={false} />
              <YAxis yAxisId="cost" orientation="right" tick={{ fontSize: 12 }} />
              <Tooltip />
              <Bar
                yAxisId="calls"
                dataKey="calls"
                name="调用量"
                fill="#1677ff"
                radius={[3, 3, 0, 0]}
              />
              <Line
                yAxisId="cost"
                type="monotone"
                dataKey="cost"
                name="成本"
                stroke="#fa8c16"
                strokeWidth={2}
                dot={false}
              />
              <Legend />
            </ComposedChart>
          </ResponsiveContainer>
        </>
      )}
    </Card>
  );
}

// ============ 执行审计卡 ============

const ACTION_NAMES: Record<string, string> = {
  DAILY_REPORT: '企微日报',
  PROFILE_REFRESH: '客户画像刷新',
  INSIGHT: '经营洞察',
};

function RunsCard({ runs }: { runs: OpsBoard['runs'] }) {
  const navigate = useNavigate();
  const statusRows = [
    { key: 'SUCCEEDED', label: '成功', color: '#52c41a' },
    { key: 'RUNNING', label: '运行中', color: '#1677ff' },
    { key: 'FAILED', label: '失败', color: '#ff4d4f' },
  ];
  const total24h = Object.values(runs.last24h).reduce((a, b) => a + b, 0);

  return (
    <Card
      title="执行审计（近 24h）"
      bordered={false}
      extra={
        <a onClick={() => navigate('/agent-runs')}>
          查看全部 <RightOutlined style={{ fontSize: 11 }} />
        </a>
      }
    >
      <div style={{ display: 'flex', gap: 32 }}>
        {statusRows.map((s) => (
          <div key={s.key}>
            <Text type="secondary" style={{ fontSize: 13 }}>
              {s.label}
            </Text>
            <div style={{ fontSize: 24, fontWeight: 600, lineHeight: '34px', color: s.color }}>
              {runs.last24h[s.key as keyof OpsBoard['runs']['last24h']] ?? 0}
            </div>
          </div>
        ))}
        <div style={{ marginLeft: 'auto', alignSelf: 'center' }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            共 {total24h} 次
          </Text>
        </div>
      </div>
      {runs.recentFailed.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <Text type="secondary" style={{ fontSize: 13 }}>
            最近失败
          </Text>
          <List
            size="small"
            dataSource={runs.recentFailed}
            renderItem={(item) => (
              <List.Item>
                <div style={{ minWidth: 0, width: '100%' }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                    <Text style={{ fontSize: 13 }}>{ACTION_NAMES[item.action] ?? item.action}</Text>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {new Date(item.startedAt).toLocaleString('zh-CN')}
                    </Text>
                  </div>
                  <Text type="secondary" style={{ fontSize: 12, display: 'block' }} ellipsis>
                    {item.error ?? '（无错误信息）'}
                  </Text>
                </div>
              </List.Item>
            )}
          />
        </div>
      )}
      {runs.recentFailed.length === 0 && (
        <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 8 }}>
          近 24h 无失败执行
        </Text>
      )}
    </Card>
  );
}

// ============ 页面 ============

function OpsBoardPage() {
  const [days, setDays] = useState<7 | 14 | 30>(7);

  const trpc = getTrpcClient() as LooseValue;
  const board = useQuery({
    queryKey: ['dashboard', 'getOpsBoard', days],
    queryFn: () => trpc.dashboard.getOpsBoard.query({ days }),
    refetchInterval: 60_000,
  });
  const data = board.data as OpsBoard | undefined;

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
          <div style={{ fontSize: 20, fontWeight: 600 }}>AI 效率</div>
          <Text type="secondary" style={{ fontSize: 13 }}>
            AI 接待效率与成本：采纳率 · 用量 · 执行健康
          </Text>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Segmented
            value={days}
            onChange={(v) => setDays(v as 7 | 14 | 30)}
            options={[
              { label: '近 7 天', value: 7 },
              { label: '近 14 天', value: 14 },
              { label: '近 30 天', value: 30 },
            ]}
          />
          <Button
            icon={<ReloadOutlined />}
            onClick={() => board.refetch()}
            loading={board.isFetching}
          >
            刷新
          </Button>
        </div>
      </div>

      {board.isLoading ? (
        <Spin size="large" style={{ display: 'block', margin: '120px auto' }} />
      ) : board.isError || !data ? (
        <Empty description="运营数据加载失败，请点击刷新重试" style={{ marginTop: 80 }} />
      ) : (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 13fr) minmax(0, 11fr)',
              gap: 16,
            }}
          >
            <CopilotCard report={data.copilot} />
            <LlmUsageCard llm={data.llm} days={days} />
          </div>
          <div style={{ marginTop: 16 }}>
            <RunsCard runs={data.runs} />
          </div>
        </>
      )}
    </div>
  );
}

export default OpsBoardPage;
