import { App as AntApp, Tag, Tooltip, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { LlmConfigForm } from '../components/LlmConfigForm';

interface LlmConfigRecord {
  id: string;
  name: string;
  apiUrl: string;
  model: string;
  enabled: boolean;
  remark?: string | null;
  updatedAt: string;
  [key: string]: unknown;
}

export function LlmConfigListPage() {
  AntApp.useApp();

  const columns: ColumnType<LlmConfigRecord>[] = [
    { title: '名称', dataIndex: 'name', key: 'name', width: 160, ellipsis: true },
    {
      title: 'API 地址',
      dataIndex: 'apiUrl',
      key: 'apiUrl',
      width: 220,
      ellipsis: true,
      render: (v: string) => (
        <Tooltip title={v}>
          <Typography.Text copyable={{ text: v, tooltips: ['复制', '已复制'] }}>
            {v}
          </Typography.Text>
        </Tooltip>
      ),
    },
    { title: '模型', dataIndex: 'model', key: 'model', width: 160, ellipsis: true },
    {
      title: '状态',
      dataIndex: 'enabled',
      key: 'enabled',
      width: 80,
      render: (v: boolean) =>
        v ? <Tag color="success">启用</Tag> : <Tag color="default">停用</Tag>,
    },
    {
      title: '备注',
      dataIndex: 'remark',
      key: 'remark',
      ellipsis: true,
      render: (v: string | null | undefined) => v || '-',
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
    <StandardListPage<LlmConfigRecord>
      resource="llmConfig"
      title="LLM 接入"
      columns={columns}
      formComponent={LlmConfigForm}
      formWidth={640}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索名称 / 模型' }]}
      permissions={{
        create: 'llmconfig:create',
        update: 'llmconfig:update',
        delete: 'llmconfig:delete',
      }}
    />
  );
}
