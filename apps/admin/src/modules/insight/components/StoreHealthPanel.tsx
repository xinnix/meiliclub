import { useMemo, useState } from 'react';
import {
  Button,
  Card,
  DatePicker,
  Empty,
  Popconfirm,
  Segmented,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined, MinusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  STORE_HEALTH_DEFAULTS,
  STORE_HEALTH_DIMENSIONS,
  type StoreHealthDimension,
  type StoreHealthSnapshot,
} from '@meiliclub/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

const { Text } = Typography;

/**
 * 门店健康度面板（/insight「门店健康」tab，H3，方案 2026-12-10 §四）：
 * 日期选择（默认昨日、限近 7 天）+ 汇总条 + 门店表（五维迷你色点/综合分/环比/missing 数，
 * 排序 = 综合分 desc 服务端已排）+ 行展开单店详情（五维卡 + 近 30 日趋势 + 指标明细 + 口径标注）
 * + 补跑（rerunStoreHealth，幂等覆盖）。数据源 dashboard.getStoreHealth*，口径单源在后端 service。
 */

// —— 五维展示名（对齐方案 §三 指标体系：引流/到店/业绩/团队/顾客） ——
const DIM_LABELS: Record<StoreHealthDimension, string> = {
  acquisition: '引流',
  visit: '到店',
  performance: '业绩',
  team: '团队',
  customer: '顾客',
};

const COLOR_GREEN = '#52c41a';
const COLOR_YELLOW = '#faad14';
const COLOR_RED = '#ff4d4f';
const COLOR_UNKNOWN = '#d9d9d9';

// —— 指标展示名（键与快照 metrics 单源 shared；mono 域指标带来源标注） ——
const METRIC_LABELS: Record<string, string> = {
  scanCount: '员工扫码数',
  newBindingCount: '新客绑定数',
  couponClaimedCount: '到店券领取数',
  couponRedeemedCount: '到店券核销数',
  couponRedeemRate: '到店券核销率',
  stockCouponRedeemedCount: '存量券核销数',
  attributedRevenueFen: '归因营收',
  performanceAmountFen: '登记业绩额（一物一码）',
  activeStaffCount: '活跃员工数',
  activeStaffRate: '活跃员工占比',
  taskDoneCount: '任务完成数',
  taskCompletionRate: '任务完成率',
  contentReceiptCount: '内容回执数',
  contentReceiptRate: '内容回执率',
  repurchaseDone: '复购客户数',
  repurchaseTotal: '复购分母',
  repurchaseRate: '复购率',
  soldCount: '售出件数（一物一码）',
  soldAmountFen: '售出金额（一物一码）',
  pointsBalanceTotal: '积分余额合计（一物一码）',
  bindingStockTotal: '绑定存量',
};

/** 快照 metrics 的全量指标键序（明细表按此序展示，快照里没有的键自然不出现） */
const METRIC_ORDER = Object.keys(METRIC_LABELS);

/** 口径标注（spec 原文；页头副标题与单店详情脚注共用） */
export const HEALTH_SCOPE_NOTE =
  '营收=归因口径（含顾客绑定门店归因）· 扫码=员工扫码 · 数据日期 T+1';

interface StoreHealthDayResponse {
  dataDate: string;
  summary: {
    storeCount: number;
    green: number;
    yellow: number;
    red: number;
    unknown: number;
    avgScore: number | null;
  };
  items: StoreHealthSnapshot[];
}

/** 分维色点/分值着色：≥绿档 → 绿、≥黄档 → 黄、否则红、缺 → 灰。
 * 阈值取代码侧默认档（STORE_HEALTH_DEFAULTS；settings 运行值不在该响应契约里，显示层兜底） */
function dimColor(score: number | null | undefined): string {
  if (score == null) return COLOR_UNKNOWN;
  if (score >= STORE_HEALTH_DEFAULTS.gradeGreen) return COLOR_GREEN;
  if (score >= STORE_HEALTH_DEFAULTS.gradeYellow) return COLOR_YELLOW;
  return COLOR_RED;
}

/** 指标值格式化：*_Fen → 元、*Rate → 百分比、其余计数 */
function fmtMetric(key: string, value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  if (key.endsWith('Fen'))
    return `¥${(value / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;
  if (key.endsWith('Rate')) return `${Math.round(value * 1000) / 10}%`;
  return String(Math.round(value * 100) / 100);
}

/** 指标环比：本期 − 前日，按指标量纲格式化（任一缺 → —） */
function fmtMetricDiff(
  key: string,
  cur: number | null | undefined,
  prev: number | null | undefined,
): string {
  if (cur == null || prev == null || !Number.isFinite(cur) || !Number.isFinite(prev)) return '—';
  const diff = cur - prev;
  const sign = diff > 0 ? '+' : diff < 0 ? '−' : '';
  const abs = Math.abs(diff);
  if (key.endsWith('Rate')) return `${sign}${(Math.round(abs * 1000) / 10).toFixed(1)}pp`;
  if (key.endsWith('Fen'))
    return `${sign}¥${(abs / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;
  return `${sign}${Math.round(abs * 100) / 100}`;
}

function Stat(props: { label: string; value: string; color?: string; sub?: string }) {
  return (
    <div>
      <Text type="secondary" style={{ fontSize: 13 }}>
        {props.label}
      </Text>
      <div style={{ fontSize: 24, fontWeight: 600, lineHeight: '34px', color: props.color }}>
        {props.value}
      </div>
      {props.sub && (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {props.sub}
        </Text>
      )}
    </div>
  );
}

/** 五维迷你色点单元格（悬浮列出五维分） */
function FiveDotsCell({ item }: { item: StoreHealthSnapshot }) {
  const title = STORE_HEALTH_DIMENSIONS.map(
    (d) => `${DIM_LABELS[d]} ${item.fiveScores?.[d] != null ? item.fiveScores[d] : '缺'}`,
  ).join(' · ');
  return (
    <Tooltip title={title}>
      <span style={{ display: 'inline-flex', gap: 4, cursor: 'default' }}>
        {STORE_HEALTH_DIMENSIONS.map((d) => (
          <span
            key={d}
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: dimColor(item.fiveScores?.[d]),
              display: 'inline-block',
            }}
          />
        ))}
      </span>
    </Tooltip>
  );
}

/** 综合分环比箭头（前一日全量列表按店 join；任一侧缺 → —） */
function ScoreDiffCell({ cur, prev }: { cur: number | null; prev: number | null | undefined }) {
  if (cur == null || prev == null) return <Text type="secondary">—</Text>;
  const diff = Math.round((cur - prev) * 10) / 10;
  if (diff > 0)
    return (
      <span style={{ color: COLOR_GREEN }}>
        <ArrowUpOutlined /> {diff.toFixed(1)}
      </span>
    );
  if (diff < 0)
    return (
      <span style={{ color: COLOR_RED }}>
        <ArrowDownOutlined /> {Math.abs(diff).toFixed(1)}
      </span>
    );
  return (
    <Text type="secondary">
      <MinusOutlined /> 持平
    </Text>
  );
}

/** 行展开单店详情：五维卡 + 近 30 日趋势 + 指标明细 + 口径标注 */
function StoreHealthDetail({ item }: { item: StoreHealthSnapshot }) {
  const trpc = getTrpcClient() as LooseValue;
  const trend = useQuery({
    queryKey: ['dashboard', 'getStoreHealthTrend', item.storeExternalId],
    queryFn: () =>
      trpc.dashboard.getStoreHealthTrend.query({ storeExternalId: item.storeExternalId, days: 30 }),
  });
  const trendChart = useMemo(
    () =>
      ((trend.data ?? []) as StoreHealthSnapshot[]).map((r) => ({
        date: r.date.slice(5),
        totalScore: r.totalScore,
      })),
    [trend.data],
  );
  const missingSet = new Set(item.missingMetrics ?? []);

  // 指标明细行：按 METRIC_ORDER 展示快照里实际记录的键；整个条目 null = 数据源不可用
  const metricRows = METRIC_ORDER.filter((k) => item.metrics?.[k] !== undefined).map((key) => {
    const entry = item.metrics?.[key] as { value: number | null; prevValue: number | null } | null;
    const missing = entry == null || entry.value == null || missingSet.has(key);
    return { key, entry, missing };
  });

  return (
    <div style={{ padding: '8px 4px' }}>
      {/* 五维卡 */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
          gap: 12,
          marginBottom: 16,
        }}
      >
        {STORE_HEALTH_DIMENSIONS.map((d) => {
          const score = item.fiveScores?.[d] ?? null;
          return (
            <Card key={d} size="small" style={{ textAlign: 'center' }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {DIM_LABELS[d]}
              </Text>
              <div style={{ fontSize: 20, fontWeight: 600, color: dimColor(score) }}>
                {score != null ? score : '缺'}
              </div>
            </Card>
          );
        })}
      </div>

      {/* 近 30 日综合分趋势 */}
      <Card size="small" title="近 30 日综合分趋势" style={{ marginBottom: 16 }}>
        {trend.isLoading ? (
          <Spin style={{ display: 'block', margin: '40px auto' }} />
        ) : trend.isError ? (
          <Empty description="趋势加载失败" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : trendChart.length === 0 ? (
          <Empty description="近 30 日暂无快照" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={trendChart}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
              <XAxis dataKey="date" tick={{ fontSize: 12 }} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
              <ChartTooltip />
              <Line
                type="monotone"
                dataKey="totalScore"
                name="综合分"
                stroke="#1677ff"
                strokeWidth={2}
                dot={{ r: 2 }}
              />
            </LineChart>
          </ResponsiveContainer>
        )}
      </Card>

      {/* 指标明细 */}
      <Card size="small" title="指标明细" style={{ marginBottom: 16 }}>
        <Table
          dataSource={metricRows}
          rowKey="key"
          size="small"
          pagination={false}
          locale={{ emptyText: '当日无指标记录' }}
          columns={[
            {
              title: '指标',
              dataIndex: 'key',
              render: (key: string, record: { missing: boolean }) => (
                <>
                  {METRIC_LABELS[key] ?? key}
                  {record.missing && (
                    <Tag style={{ marginLeft: 8 }} color="default">
                      缺失
                    </Tag>
                  )}
                </>
              ),
            },
            {
              title: '本期值',
              key: 'value',
              width: 140,
              align: 'right',
              render: (
                _: unknown,
                record: { key: string; entry: { value: number | null } | null; missing: boolean },
              ) => (
                <span style={{ color: record.missing ? '#bfbfbf' : undefined }}>
                  {fmtMetric(record.key, record.entry?.value)}
                </span>
              ),
            },
            {
              title: '环比（前日）',
              key: 'diff',
              width: 140,
              align: 'right',
              render: (
                _: unknown,
                record: {
                  key: string;
                  entry: { value: number | null; prevValue: number | null } | null;
                  missing: boolean;
                },
              ) => (
                <span style={{ color: record.missing ? '#bfbfbf' : undefined }}>
                  {fmtMetricDiff(record.key, record.entry?.value, record.entry?.prevValue)}
                </span>
              ),
            },
          ]}
        />
      </Card>

      {/* 口径标注 + 缺失指标 */}
      <Text type="secondary" style={{ fontSize: 12 }}>
        口径：{HEALTH_SCOPE_NOTE}
        {(item.missingMetrics?.length ?? 0) > 0 && (
          <>；缺失指标：{item.missingMetrics!.join('、')}</>
        )}
      </Text>
    </div>
  );
}

export default function StoreHealthPanel() {
  const trpc = getTrpcClient() as LooseValue;
  const [searchParams, setSearchParams] = useSearchParams();
  const [date, setDate] = useState<Dayjs>(dayjs().subtract(1, 'day'));
  const dateStr = date?.format('YYYY-MM-DD') ?? '';
  const prevDateStr = date?.subtract(1, 'day').format('YYYY-MM-DD') ?? '';

  const rawGrade = searchParams.get('grade')?.toUpperCase() ?? '';
  const gradeFilter: 'ALL' | 'RED' | 'YELLOW' | 'GREEN' =
    rawGrade === 'RED' || rawGrade === 'YELLOW' || rawGrade === 'GREEN' ? rawGrade : 'ALL';

  const setGradeFilter = (next: 'ALL' | 'RED' | 'YELLOW' | 'GREEN') => {
    const params = new URLSearchParams(searchParams);
    if (next === 'ALL') params.delete('grade');
    else params.set('grade', next);
    setSearchParams(params, { replace: true });
  };

  const health = useQuery({
    queryKey: ['dashboard', 'getStoreHealth', dateStr],
    queryFn: () => trpc.dashboard.getStoreHealth.query({ date: dateStr }),
  });
  // 前一日全量：综合分环比箭头数据源（按店 join）
  const prevHealth = useQuery({
    queryKey: ['dashboard', 'getStoreHealth', prevDateStr],
    queryFn: () => trpc.dashboard.getStoreHealth.query({ date: prevDateStr }),
  });

  const data = health.data as StoreHealthDayResponse | undefined;
  const filteredItems = useMemo(() => {
    const items = data?.items ?? [];
    if (gradeFilter === 'ALL') return items;
    return items.filter((item) => item.grade === gradeFilter);
  }, [data?.items, gradeFilter]);
  const prevScoreByStore = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const it of (prevHealth.data as StoreHealthDayResponse | undefined)?.items ?? []) {
      map.set(it.storeExternalId, it.totalScore ?? null);
    }
    return map;
  }, [prevHealth.data]);

  const [rerunning, setRerunning] = useState(false);
  const runRerun = async () => {
    setRerunning(true);
    try {
      const res = (await trpc.dashboard.rerunStoreHealth.mutate({ date: dateStr })) as {
        storeCount: number;
        missingCount: number;
      };
      message.success(`补跑完成：${res.storeCount} 家门店，${res.missingCount} 家存在缺失指标`);
      void health.refetch();
      void prevHealth.refetch();
    } catch (e) {
      message.error(`补跑失败：${(e as Error)?.message ?? e}`);
    } finally {
      setRerunning(false);
    }
  };

  // 视图日期窗 = 补跑窗：今日与过去 7 天（UTC+8；T+1 口径下今日通常无数据，可补跑生成）
  const disabledDate = (d: Dayjs) =>
    d.isAfter(dayjs(), 'day') || d.isBefore(dayjs().subtract(7, 'day'), 'day');

  const summary = data?.summary;

  return (
    <div>
      {/* —— 工具条：日期选择（左） + 补跑（右） —— */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 16,
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <DatePicker
            allowClear={false}
            value={date}
            onChange={(d) => setDate(d)}
            disabledDate={disabledDate}
          />
          <Segmented
            value={gradeFilter}
            onChange={(v) => setGradeFilter(v as 'ALL' | 'RED' | 'YELLOW' | 'GREEN')}
            options={[
              { label: '全部档位', value: 'ALL' },
              { label: `红档 (${summary?.red ?? 0})`, value: 'RED' },
              { label: `黄档 (${summary?.yellow ?? 0})`, value: 'YELLOW' },
              { label: `绿档 (${summary?.green ?? 0})`, value: 'GREEN' },
            ]}
          />
        </div>
        <Popconfirm
          title={`确认补跑 ${dateStr} 快照？`}
          description="将重算该日全量门店并覆盖已有快照（幂等）"
          onConfirm={() => void runRerun()}
        >
          <Button type="primary" loading={rerunning}>
            补跑
          </Button>
        </Popconfirm>
      </div>

      {/* —— 汇总条 —— */}
      {health.isLoading ? (
        <Spin size="large" style={{ display: 'block', margin: '120px auto' }} />
      ) : health.isError || !data ? (
        <Empty description="门店健康数据加载失败，请重试" style={{ marginTop: 80 }} />
      ) : (
        <>
          <Card size="small" bordered={false} style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', gap: 56, flexWrap: 'wrap', alignItems: 'center' }}>
              <Stat
                label="门店数"
                value={String(summary!.storeCount)}
                sub={summary && summary.unknown > 0 ? `${summary.unknown} 家无评分` : undefined}
              />
              <Stat
                label="平均分"
                value={summary?.avgScore != null ? summary.avgScore.toFixed(1) : '—'}
              />
              <Stat label="绿" value={String(summary?.green ?? 0)} color={COLOR_GREEN} />
              <Stat label="黄" value={String(summary?.yellow ?? 0)} color={COLOR_YELLOW} />
              <Stat label="红" value={String(summary?.red ?? 0)} color={COLOR_RED} />
            </div>
          </Card>

          {/* —— 门店表（综合分 desc 由服务端排序；行展开单店详情） —— */}
          <Card size="small" bordered={false} title={`门店健康（${data.dataDate}）`}>
            <Table<StoreHealthSnapshot>
              dataSource={filteredItems}
              rowKey="storeExternalId"
              size="small"
              pagination={{ pageSize: 20, showSizeChanger: false, hideOnSinglePage: true }}
              locale={{
                emptyText: '该日期暂无快照（T+1 晨间自动生成，也可右上角补跑立即生成）',
              }}
              expandable={{
                expandedRowRender: (record) => <StoreHealthDetail item={record} />,
              }}
              columns={[
                {
                  title: '门店',
                  dataIndex: 'storeName',
                  key: 'storeName',
                  render: (name: string, record: StoreHealthSnapshot) => (
                    <Link to={`/stores/ext:${record.storeExternalId}`} style={{ fontWeight: 500 }}>
                      {name}
                    </Link>
                  ),
                },
                {
                  title: '五维',
                  key: 'fiveDots',
                  width: 120,
                  render: (_: unknown, record: StoreHealthSnapshot) => (
                    <FiveDotsCell item={record} />
                  ),
                },
                {
                  title: '综合分',
                  dataIndex: 'totalScore',
                  key: 'totalScore',
                  width: 110,
                  align: 'right',
                  render: (val: number | null, record: StoreHealthSnapshot) => (
                    <span
                      style={{ fontWeight: 600, color: dimColor(val) }}
                      title={
                        record.grade === 'UNKNOWN' ? '无评分（指标全缺）' : `分档 ${record.grade}`
                      }
                    >
                      {val != null ? val.toFixed(1) : '—'}
                    </span>
                  ),
                },
                {
                  title: '环比',
                  key: 'diff',
                  width: 110,
                  align: 'right',
                  render: (_: unknown, record: StoreHealthSnapshot) => (
                    <ScoreDiffCell
                      cur={record.totalScore ?? null}
                      prev={prevScoreByStore.get(record.storeExternalId)}
                    />
                  ),
                },
                {
                  title: '缺失指标',
                  key: 'missing',
                  width: 110,
                  align: 'right',
                  render: (_: unknown, record: StoreHealthSnapshot) =>
                    (record.missingMetrics?.length ?? 0) > 0 ? (
                      <span style={{ color: COLOR_YELLOW }}>
                        {record.missingMetrics!.length} 项
                      </span>
                    ) : (
                      <Text type="secondary">—</Text>
                    ),
                },
                {
                  title: '操作',
                  key: 'actions',
                  width: 96,
                  align: 'right',
                  render: (_: unknown, record: StoreHealthSnapshot) => (
                    <Link to={`/stores/ext:${record.storeExternalId}`}>门店详情</Link>
                  ),
                },
              ]}
            />
          </Card>
        </>
      )}
    </div>
  );
}
