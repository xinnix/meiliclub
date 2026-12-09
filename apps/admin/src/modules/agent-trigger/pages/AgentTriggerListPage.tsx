import { App as AntApp, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { AgentTriggerForm } from '../components/AgentTriggerForm';
import type { LooseValue } from '../../../types/api';

interface AgentTriggerRecord {
  id: string;
  name: string;
  action: string;
  schedule: string;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  updatedAt: string;
  [key: string]: unknown;
}

const ACTION_LABELS: Record<string, { label: string; color: string }> = {
  GENERATE_TASK: { label: '生成跟进任务', color: 'blue' },
  PROFILE_REFRESH: { label: '刷新客户画像', color: 'purple' },
  SUMMARY_REPORT: { label: '经营日报', color: 'geekblue' },
  STAFF_DAILY_REPORT: { label: '员工日报', color: 'cyan' },
};

const SCHEDULE_LABELS: Record<string, string> = {
  HOURLY: '每小时',
  DAILY_04: '每天 04:00',
  DAILY_09: '每天 09:00',
  DAILY_20: '每天 20:00',
  DAILY_21: '每天 21:00',
  ON_EVENT: '事件驱动',
};

export function AgentTriggerListPage() {
  const { message } = AntApp.useApp();

  const columns: ColumnType<AgentTriggerRecord>[] = [
    { title: '名称', dataIndex: 'name', key: 'name', width: 200, ellipsis: true },
    {
      title: '动作',
      dataIndex: 'action',
      key: 'action',
      width: 130,
      render: (v: string) => {
        const meta = ACTION_LABELS[v] ?? { label: v, color: 'default' };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '调度',
      dataIndex: 'schedule',
      key: 'schedule',
      width: 110,
      render: (v: string) => SCHEDULE_LABELS[v] ?? v,
    },
    {
      title: '状态',
      dataIndex: 'enabled',
      key: 'enabled',
      width: 80,
      render: (v: boolean) =>
        v ? <Tag color="success">启用</Tag> : <Tag color="default">停用</Tag>,
    },
    {
      title: '上次执行',
      dataIndex: 'lastRunAt',
      key: 'lastRunAt',
      width: 150,
      render: (v: string | null) => (v ? new Date(v).toLocaleString('zh-CN') : '-'),
    },
    {
      title: '下次执行',
      dataIndex: 'nextRunAt',
      key: 'nextRunAt',
      width: 150,
      render: (v: string | null) => (v ? new Date(v).toLocaleString('zh-CN') : '-'),
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 150,
      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
    },
  ];

  return (
    <StandardListPage<AgentTriggerRecord>
      resource="agentTrigger"
      title="定时触发器"
      columns={columns}
      formComponent={AgentTriggerForm}
      formWidth={640}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索名称' }]}
      permissions={{
        create: 'agenttrigger:create',
        update: 'agenttrigger:update',
        delete: 'agenttrigger:delete',
      }}
      renderRowActions={(record) => (
        <Typography.Link
          onClick={async () => {
            const { getTrpcClient } = await import('../../../shared/trpc/trpcClient');
            const trpc = getTrpcClient() as LooseValue;
            try {
              const res = await trpc.agentTrigger.runOnce.mutate({ id: record.id });
              message.success('已开始执行，稍后在「执行审计」查看结果');
              // 静态引用 runId 避免未使用告警（审计页按触发器筛选查看）
              void res;
            } catch {
              message.error('触发失败，请稍后重试');
            }
          }}
        >
          立即执行
        </Typography.Link>
      )}
    />
  );
}
