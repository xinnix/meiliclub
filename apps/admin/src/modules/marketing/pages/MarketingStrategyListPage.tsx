import { Space, Button, message, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useUpdate } from '@refinedev/core';
import { MARKETING_ACTION_META, MARKETING_DECISION_MODE_META } from '@meiliclub/shared';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { MarketingStrategyForm } from '../components/MarketingStrategyForm';
import type { LooseValue } from '../../../types/api';

interface MarketingStrategyRecord {
  id: string;
  name: string;
  triggerEventType: string;
  subjectType: string;
  decisionMode: string;
  action: string;
  status: string;
  isWelcomeDefault?: boolean;
  couponTemplate?: { id: string; name: string } | null;
  _count?: { runs: number };
  updatedAt: string;
  [key: string]: unknown;
}

const statusColor: Record<string, string> = {
  ENABLED: 'green',
  DISABLED: 'orange',
  ARCHIVED: 'default',
};

const columns: ColumnType<MarketingStrategyRecord>[] = [
  { title: '策略名', dataIndex: 'name', key: 'name', width: 200 },
  {
    title: '动作',
    dataIndex: 'action',
    key: 'action',
    width: 140,
    render: (v: string) => MARKETING_ACTION_META[v]?.label ?? v,
  },
  {
    title: '触发事件',
    dataIndex: 'triggerEventType',
    key: 'triggerEventType',
    width: 200,
  },
  {
    title: '决策',
    dataIndex: 'decisionMode',
    key: 'decisionMode',
    width: 100,
    render: (v: string) => MARKETING_DECISION_MODE_META[v]?.label ?? v,
  },
  {
    title: '对象',
    dataIndex: 'subjectType',
    key: 'subjectType',
    width: 80,
    render: (v: string) => (v === 'USER' ? '小程序用户' : '企微客户'),
  },
  {
    title: '卡模板',
    key: 'couponTemplate',
    width: 160,
    render: (_v, record) => (record as LooseValue).couponTemplate?.name ?? '-',
  },
  {
    title: '默认福利',
    dataIndex: 'isWelcomeDefault',
    key: 'isWelcomeDefault',
    width: 90,
    render: (v: boolean) => (v ? <Tag color="purple">全局默认</Tag> : '-'),
  },
  {
    title: '运行数',
    key: 'runs',
    width: 80,
    render: (_v, record) => (record as LooseValue)._count?.runs ?? 0,
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 80,
    render: (v: string) => <Tag color={statusColor[v]}>{v}</Tag>,
  },
];

export function MarketingStrategyListPage() {
  const { mutate: updateStrategy } = useUpdate();

  return (
    <StandardListPage<MarketingStrategyRecord>
      resource="marketing.strategy"
      title="营销策略"
      columns={columns}
      formComponent={MarketingStrategyForm}
      formWidth={640}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索策略名' }]}
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          options: [
            { value: 'ENABLED', label: '启用' },
            { value: 'DISABLED', label: '停用' },
            { value: 'ARCHIVED', label: '归档' },
          ],
        },
      ]}
      permissions={{
        create: 'marketingStrategy:create',
        update: 'marketingStrategy:update',
        delete: 'marketingStrategy:delete',
      }}
      renderRowActions={(record) => (
        <Space size="small">
          {record.status !== 'ENABLED' && (
            <Button
              size="small"
              type="link"
              onClick={() =>
                updateStrategy(
                  {
                    resource: 'marketing.strategy',
                    id: record.id,
                    meta: { action: 'update' },
                    values: { status: 'ENABLED' },
                  },
                  { onSuccess: () => message.success('已启用，事件命中即触发') },
                )
              }
            >
              启用
            </Button>
          )}
          {record.status === 'ENABLED' && (
            <Button
              size="small"
              type="link"
              onClick={() =>
                updateStrategy(
                  {
                    resource: 'marketing.strategy',
                    id: record.id,
                    meta: { action: 'update' },
                    values: { status: 'DISABLED' },
                  },
                  { onSuccess: () => message.success('已停用（历史不补发）') },
                )
              }
            >
              停用
            </Button>
          )}
        </Space>
      )}
    />
  );
}
