import { App as AntApp, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { AgentPipelineForm } from '../components/AgentPipelineForm';

interface AgentPipelineRecord {
  id: string;
  sceneKey: string;
  name: string;
  enabled: boolean;
  version: number;
  updatedAt: string;
  [key: string]: unknown;
}

/** steps 概览：按顺序拼步骤类型标签（branch 折叠为「分支×N」） */
function stepsSummary(steps: unknown): string {
  const arr = (steps as { steps?: Array<{ type: string; cases?: unknown[] }> })?.steps ?? [];
  return (
    arr.map((s) => (s.type === 'branch' ? `分支×${s.cases?.length ?? 0}` : s.type)).join(' → ') ||
    '-'
  );
}

export function AgentPipelineListPage() {
  AntApp.useApp();

  const columns: ColumnType<AgentPipelineRecord>[] = [
    { title: '名称', dataIndex: 'name', key: 'name', width: 180, ellipsis: true },
    {
      title: '场景键',
      dataIndex: 'sceneKey',
      key: 'sceneKey',
      width: 140,
      render: (v: string) => (
        <Typography.Text code copyable={{ tooltips: ['复制', '已复制'] }}>
          {v}
        </Typography.Text>
      ),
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
      title: '步骤编排',
      key: 'steps',
      ellipsis: true,
      render: (_, record) => (
        <Typography.Text code style={{ fontSize: 12 }}>
          {stepsSummary(record.steps)}
        </Typography.Text>
      ),
    },
    { title: '版本', dataIndex: 'version', key: 'version', width: 70 },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 150,
      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
    },
  ];

  return (
    <StandardListPage<AgentPipelineRecord>
      resource="agentPipeline"
      title="接待管线"
      columns={columns}
      formComponent={AgentPipelineForm}
      formWidth={760}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索名称 / 场景键' }]}
      permissions={{
        create: 'agentpipeline:create',
        update: 'agentpipeline:update',
        delete: 'agentpipeline:delete',
      }}
    />
  );
}
