import { useState } from 'react';
import { App as AntApp, Button, Modal, Radio, Select, Space, Tag, Typography } from 'antd';
import { useInvalidate } from '@refinedev/core';
import { useQuery } from '@tanstack/react-query';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { AgentProfileForm } from '../components/AgentProfileForm';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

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

interface LlmConfigItem {
  id: string;
  name: string;
  model: string;
  enabled: boolean;
}

/**
 * 批量设置接入（跟随默认 / 全量应用指定接入）：
 * 「对话默认接入」被场景级绑定压住（specific beats general）时，这里是把全站拉回默认路径的一键入口。
 * 覆盖各自现有绑定，可逆（再执行另一模式即恢复）。
 */
const BatchBindingModal = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [mode, setMode] = useState<'follow' | 'assign'>('follow');
  const [configId, setConfigId] = useState<string>();
  const [submitting, setSubmitting] = useState(false);

  const { data: configs, isPending } = useQuery({
    queryKey: ['llmConfig', 'list', 'batch-binding'],
    queryFn: async () => {
      const res: LooseValue = await (getTrpcClient() as LooseValue).llmConfig.getMany.query({
        limit: 200,
      });
      return (res as { items: LlmConfigItem[] }).items;
    },
    enabled: open && mode === 'assign',
  });

  const submit = async () => {
    setSubmitting(true);
    try {
      const client = getTrpcClient() as LooseValue;
      const res: LooseValue =
        mode === 'follow'
          ? await client.agentProfile.followDefaultAll.mutate()
          : await client.agentProfile.applyConfigToAll.mutate({ llmConfigId: configId! });
      message.success(`已更新 ${(res as { updated: number }).updated} 个对话场景，改动即时生效`);
      invalidate({ resource: 'agentProfile', invalidates: ['list'] });
      onClose();
    } catch (e) {
      message.error(`批量设置失败：${(e as Error)?.message ?? e}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title="批量设置对话场景接入"
      open={open}
      onCancel={onClose}
      onOk={submit}
      okText="应用"
      okButtonProps={{
        disabled: mode === 'assign' && !configId,
        loading: submitting,
        danger: true,
      }}
      width={520}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Typography.Text type="secondary">
          将覆盖<strong>全部对话场景</strong>的现有绑定（各场景可随时单独重新设置）。
        </Typography.Text>
        <Radio.Group
          value={mode}
          onChange={(e) => setMode(e.target.value as 'follow' | 'assign')}
          options={[
            {
              value: 'follow',
              label: '全部跟随默认（清除绑定，统一走平台参数「对话默认接入」）',
            },
            { value: 'assign', label: '全部绑定指定接入' },
          ]}
        />
        {mode === 'assign' && (
          <Select
            style={{ width: '100%' }}
            placeholder={isPending ? '加载接入列表…' : '选择 LLM 接入'}
            value={configId}
            onChange={setConfigId}
            options={(configs ?? []).map((c) => ({
              value: c.id,
              label: c.enabled ? `${c.name}（${c.model}）` : `${c.name}（已停用）`,
              disabled: !c.enabled,
            }))}
          />
        )}
      </Space>
    </Modal>
  );
};

export function AgentProfileListPage() {
  AntApp.useApp();
  const [batchOpen, setBatchOpen] = useState(false);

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
      width: 110,
      render: (v: boolean, record: AgentProfileRecord) =>
        record.sceneKey === 'welcome_msg' ? (
          <Tag color="blue">固定文案</Tag>
        ) : v ? (
          <Tag color="success">启用</Tag>
        ) : (
          <Tag color="default">停用</Tag>
        ),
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
      render: (v: string | null | undefined) => v || <Tag style={{ fontSize: 12 }}>跟随默认</Tag>,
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
    <>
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
        specialActions={<Button onClick={() => setBatchOpen(true)}>批量设置接入</Button>}
      />
      <BatchBindingModal open={batchOpen} onClose={() => setBatchOpen(false)} />
    </>
  );
}
