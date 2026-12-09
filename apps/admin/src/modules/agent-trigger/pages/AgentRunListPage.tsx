import { useState } from 'react';
import { Button, Descriptions, Drawer, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import {
  StaffDailyReportFanoutRunOutputSchema,
  StaffDailyReportRunOutputSchema,
  SummaryReportRunOutputSchema,
} from '@meiliclub/shared';

interface AgentRunRecord {
  id: string;
  action: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  output: unknown;
  error: string | null;
  trigger?: { id: string; name: string; action: string } | null;
  [key: string]: unknown;
}

const STATUS_META: Record<string, { color: string; label: string }> = {
  RUNNING: { color: 'processing', label: '执行中' },
  SUCCEEDED: { color: 'success', label: '成功' },
  FAILED: { color: 'error', label: '失败' },
};

const ACTION_LABELS: Record<string, string> = {
  GENERATE_TASK: '生成跟进任务',
  PROFILE_REFRESH: '刷新客户画像',
  SUMMARY_REPORT: '经营日报',
  STAFF_DAILY_REPORT: '员工日报',
};

const PUSH_STATUS_META: Record<string, { color: string; label: string }> = {
  SENT: { color: 'success', label: '已推送企微' },
  SKIPPED_WECOM_NOT_CONFIGURED: { color: 'default', label: '未推送：企微凭据未配置' },
  SKIPPED_NO_WECOM_MAPPING: { color: 'warning', label: '未推送：员工↔企微无映射' },
  FAILED: { color: 'error', label: '推送失败' },
};

/** STAFF_DAILY_REPORT output 渲染：父 run（扇出聚合）与子 run（单人日报）两种形状 */
function StaffDailyReportOutput({ output }: { output: unknown }) {
  const fan = StaffDailyReportFanoutRunOutputSchema.safeParse(output);
  if (fan.success) {
    const d = fan.data;
    return (
      <div>
        <Descriptions
          size="small"
          column={2}
          bordered
          items={[
            { key: 'date', label: '日期', children: d.date },
            {
              key: 'generated',
              label: '生成人数',
              children: `${d.generated}（降级 ${d.degraded} / 失败 ${d.failed}）`,
            },
          ]}
        />
        <div style={{ marginTop: 12 }}>
          {d.persons.map((p) => (
            <Tag key={p.runId} color="cyan">
              {p.name}（{p.scope}）
            </Tag>
          ))}
        </div>
      </div>
    );
  }
  const r = StaffDailyReportRunOutputSchema.safeParse(output);
  if (!r.success) {
    return <Typography.Text code>{JSON.stringify(output)}</Typography.Text>;
  }
  const d = r.data;
  const push = d.push ? PUSH_STATUS_META[d.push.status] : null;
  return (
    <div>
      <Descriptions
        size="small"
        column={2}
        bordered
        items={[
          { key: 'date', label: '日期', children: d.date },
          {
            key: 'person',
            label: '员工',
            children: `${d.person.name}（${d.person.scope} · ${d.person.dealerName}）`,
          },
          {
            key: 'counts',
            label: '完成情况',
            children: `待办 ${d.counts.todo} / 完成 ${d.counts.done} / 逾期 ${d.counts.overdue} / 紧急 ${d.counts.urgent}`,
          },
          {
            key: 'anomalies',
            label: '异常',
            children: `逾期 ${d.anomalies.overdueTotal} 条 / 被催办 ${d.anomalies.urgedTotal} 条`,
          },
          ...(push
            ? [{ key: 'push', label: '推送', children: <Tag color={push.color}>{push.label}</Tag> }]
            : []),
        ]}
      />
      {d.summary.rows.length > 0 && (
        <Descriptions
          size="small"
          column={1}
          bordered
          style={{ marginTop: 12 }}
          title={d.summary.title}
          items={d.summary.rows.map((row, i) => ({
            key: i,
            label: String(row.name ?? '-'),
            children: `待办 ${row.todo ?? '-'} / 完成 ${row.done ?? '-'}${
              row.pct != null ? `（${row.pct}%）` : ''
            }`,
          }))}
        />
      )}
      {d.narrative ? (
        <>
          <Tag color={d.degraded ? 'orange' : 'geekblue'} style={{ marginTop: 12 }}>
            {d.degraded ? '模板兜底' : 'AI 生成'}
          </Tag>
          <Typography.Paragraph style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>
            {d.narrative}
          </Typography.Paragraph>
        </>
      ) : (
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 12 }}>
          日报正文未生成
        </Typography.Text>
      )}
    </div>
  );
}

/** fen→元 展示（metrics 内金额字段按 key 启发式识别） */
function fmtMetricValue(key: string, value: unknown): string {
  if (value == null) return '-';
  if (/Fen$|fen/.test(key) && typeof value === 'number') {
    return `${(value / 100).toFixed(2)} 元`;
  }
  if (Array.isArray(value)) return `${value.length} 项`;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** SUMMARY_REPORT output 渲染：window/metrics 分块 + narrative */
function SummaryReportOutput({ output }: { output: unknown }) {
  const r = SummaryReportRunOutputSchema.safeParse(output);
  if (!r.success) {
    return <Typography.Text code>{JSON.stringify(output)}</Typography.Text>;
  }
  const { window: win, metrics, narrative } = r.data;
  return (
    <div>
      <Descriptions
        size="small"
        column={2}
        items={[
          { key: 'since', label: '窗口起', children: new Date(win.since).toLocaleString('zh-CN') },
          { key: 'until', label: '窗口止', children: new Date(win.until).toLocaleString('zh-CN') },
        ]}
      />
      <Descriptions
        size="small"
        column={2}
        bordered
        style={{ marginTop: 12 }}
        items={Object.entries(metrics).map(([k, v]) => ({
          key: k,
          label: k,
          children: <span style={{ wordBreak: 'break-all' }}>{fmtMetricValue(k, v)}</span>,
        }))}
      />
      {narrative ? (
        <>
          <Tag color="geekblue" style={{ marginTop: 12 }}>
            AI 生成
          </Tag>
          <Typography.Paragraph style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>
            {narrative}
          </Typography.Paragraph>
        </>
      ) : (
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 12 }}>
          LLM 叙事未生成（不影响指标产出）
        </Typography.Text>
      )}
    </div>
  );
}

/** AgentRun 执行审计（只读）：时间/触发器/动作/状态/耗时/错误；行「详情」开 Drawer 看产出 */
export function AgentRunListPage() {
  const [detail, setDetail] = useState<AgentRunRecord | null>(null);

  const columns: ColumnType<AgentRunRecord>[] = [
    {
      title: '时间',
      dataIndex: 'startedAt',
      key: 'startedAt',
      width: 160,
      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
    },
    {
      title: '触发器',
      key: 'trigger',
      width: 200,
      ellipsis: true,
      render: (_, r) =>
        r.trigger?.name ?? <Typography.Text type="secondary">手动/已删</Typography.Text>,
    },
    {
      title: '动作',
      dataIndex: 'action',
      key: 'action',
      width: 120,
      render: (v: string) => ACTION_LABELS[v] ?? v,
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (v: string) => {
        const meta = STATUS_META[v] ?? { color: 'default', label: v };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '耗时',
      dataIndex: 'durationMs',
      key: 'durationMs',
      width: 100,
      render: (v: number | null) => (v != null ? `${(v / 1000).toFixed(1)}s` : '-'),
    },
    {
      title: '错误',
      dataIndex: 'error',
      key: 'error',
      ellipsis: true,
      render: (v: string | null) =>
        v ? <Typography.Text type="danger">{v}</Typography.Text> : '-',
    },
  ];

  return (
    <>
      <StandardListPage<AgentRunRecord>
        resource="agentRun"
        title="执行审计"
        columns={columns}
        hideCreateButton
        renderRowActions={(record) => (
          <Button type="link" size="small" onClick={() => setDetail(record)}>
            详情
          </Button>
        )}
      />
      <Drawer
        title="执行详情"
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
                { key: 'trigger', label: '触发器', children: detail.trigger?.name ?? '-' },
                {
                  key: 'action',
                  label: '动作',
                  children: ACTION_LABELS[detail.action] ?? detail.action,
                },
                {
                  key: 'status',
                  label: '状态',
                  children: STATUS_META[detail.status]?.label ?? detail.status,
                },
                {
                  key: 'duration',
                  label: '耗时',
                  children:
                    detail.durationMs != null ? `${(detail.durationMs / 1000).toFixed(1)}s` : '-',
                },
                {
                  key: 'started',
                  label: '开始',
                  children: new Date(detail.startedAt).toLocaleString('zh-CN'),
                },
                {
                  key: 'finished',
                  label: '结束',
                  children: detail.finishedAt
                    ? new Date(detail.finishedAt).toLocaleString('zh-CN')
                    : '-',
                },
              ]}
            />
            {detail.error && (
              <Typography.Paragraph type="danger" style={{ marginTop: 12, whiteSpace: 'pre-wrap' }}>
                {detail.error}
              </Typography.Paragraph>
            )}
            <div style={{ marginTop: 16 }}>
              {detail.action === 'SUMMARY_REPORT' ? (
                <SummaryReportOutput output={detail.output} />
              ) : detail.action === 'STAFF_DAILY_REPORT' ? (
                <StaffDailyReportOutput output={detail.output} />
              ) : (
                <Descriptions
                  size="small"
                  column={1}
                  bordered
                  items={Object.entries((detail.output as Record<string, unknown>) ?? {}).map(
                    ([k, v]) => ({
                      key: k,
                      label: k,
                      children: <span>{fmtMetricValue(k, v)}</span>,
                    }),
                  )}
                />
              )}
            </div>
          </>
        )}
      </Drawer>
    </>
  );
}
