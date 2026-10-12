import { App as AntApp, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { AgentProfileForm } from '../components/AgentProfileForm';

interface AgentProfileRecord {
  id: string;
  sceneKey: string;
  name: string;
  enabled: boolean;
  personaPrompt?: string | null;
  fallbackText?: string | null;
  llmModel?: string | null;
  llmTemperature?: number | null;
  llmConfig?: { name: string } | null;
  updatedAt: string;
  [key: string]: unknown;
}

export function AgentProfileListPage() {
  AntApp.useApp();

  const columns: ColumnType<AgentProfileRecord>[] = [
    { title: '名称', dataIndex: 'name', key: 'name', width: 160, ellipsis: true },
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
      title: '人设提示词',
      dataIndex: 'personaPrompt',
      key: 'personaPrompt',
      ellipsis: true,
      render: (v: string | null | undefined) => v || '-',
    },
    {
      title: '关联 LLM',
      key: 'llmConfig',
      dataIndex: ['llmConfig', 'name'],
      width: 120,
      ellipsis: true,
      render: (v: string | null | undefined) => v || '-',
    },
    {
      title: '模型覆盖',
      dataIndex: 'llmModel',
      key: 'llmModel',
      width: 120,
      render: (v: string | null | undefined) => v || '-',
    },
    {
      title: '温度覆盖',
      dataIndex: 'llmTemperature',
      key: 'llmTemperature',
      width: 90,
      render: (v: number | null | undefined) => v ?? '-',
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
    <StandardListPage<AgentProfileRecord>
      resource="agentProfile"
      title="AI 配置"
      columns={columns}
      formComponent={AgentProfileForm}
      formWidth={640}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索名称 / 场景键' }]}
      autoOpenEditParam="sceneKey"
      permissions={{
        create: 'agentprofile:create',
        update: 'agentprofile:update',
        delete: 'agentprofile:delete',
      }}
    />
  );
}
