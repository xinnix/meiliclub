import { Tag, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { MARKETING_RUN_STATUS_META, MARKETING_DECISION_MODE_META } from '@meiliclub/shared';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import type { LooseValue } from '../../../types/api';

interface MarketingRunRecord {
  id: string;
  eventType: string;
  subjectType: string;
  subjectId: string;
  decisionMode: string;
  status: string;
  grantRef?: string | null;
  handledBy?: string | null;
  decision?: { reason?: string; skipReason?: string } | null;
  strategy?: { id: string; name: string; action: string } | null;
  createdAt: string;
  [key: string]: unknown;
}

const statusColor: Record<string, string> = {
  PENDING: 'default',
  EXECUTED: 'green',
  SUGGESTED: 'blue',
  CONFIRMED: 'green',
  DISMISSED: 'default',
  EXPIRED: 'default',
  SKIPPED: 'orange',
  FAILED: 'red',
};

const columns: ColumnsType<MarketingRunRecord> = [
  {
    title: '策略',
    key: 'strategy',
    width: 180,
    render: (_v, record) => (record as LooseValue).strategy?.name ?? '-',
  },
  { title: '事件', dataIndex: 'eventType', key: 'eventType', width: 180 },
  {
    title: '对象',
    key: 'subject',
    width: 140,
    render: (_v, record) => (
      <Tooltip title={`${record.subjectType}:${record.subjectId}`}>
        {record.subjectType === 'USER' ? '用户 ' : '客户 '}
        {record.subjectId.slice(-8)}
      </Tooltip>
    ),
  },
  {
    title: '决策',
    dataIndex: 'decisionMode',
    key: 'decisionMode',
    width: 90,
    render: (v: string) => MARKETING_DECISION_MODE_META[v]?.label ?? v,
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 110,
    render: (v: string, record) => (
      <Tooltip
        title={
          (record as LooseValue).decision?.skipReason ??
          (record as LooseValue).decision?.reason ??
          record.status
        }
      >
        <Tag color={statusColor[v] ?? 'default'}>{MARKETING_RUN_STATUS_META[v]?.label ?? v}</Tag>
      </Tooltip>
    ),
  },
  {
    title: '决策理由',
    key: 'reason',
    ellipsis: true,
    render: (_v, record) => (record as LooseValue).decision?.reason ?? '-',
  },
  {
    title: '发放凭证',
    dataIndex: 'grantRef',
    key: 'grantRef',
    width: 130,
    render: (v?: string | null) => (v ? <Tag>{v.slice(-10)}</Tag> : '-'),
  },
  {
    title: '处理人',
    dataIndex: 'handledBy',
    key: 'handledBy',
    width: 110,
    render: (v) => v ?? '-',
  },
  {
    title: '时间',
    dataIndex: 'createdAt',
    key: 'createdAt',
    width: 160,
    render: (v: string) => new Date(v).toLocaleString('zh-CN'),
  },
];

export function MarketingRunListPage() {
  return (
    <StandardListPage<MarketingRunRecord>
      resource="marketing.run"
      title="营销记录"
      hideCreateButton
      columns={columns}
      searchFields={[{ field: 'search', placeholder: '按主体 ID 搜索' }]}
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          options: Object.entries(MARKETING_RUN_STATUS_META).map(([value, meta]) => ({
            value,
            label: meta.label,
          })),
        },
      ]}
      permissions={{
        create: 'marketingRun:read',
        update: 'marketingRun:read',
        delete: 'marketingRun:read',
      }}
    />
  );
}
