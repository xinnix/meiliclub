import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, Input, Segmented, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

/**
 * 工具清单（只读内省）：展示各注册表登记的业务工具
 * （boss = 经营洞察 / kf = 客服顾客自助查询 / staff = 员工端助手「小芬」 / mall = 商城导购）。
 * 工具由代码定义（非配置实体），此处供「AI 能力配置」侧查看各场景 agent 能查什么、参数是什么。
 * 平台列标注数据归属（品牌商城本地 / 一物一码签名通道跨平台查）。
 * 非 CRUD 数据页，豁免 StandardListPage（无 resource/增删改语义，与 Dashboard 同类）。
 */

const trpc = getTrpcClient() as LooseValue;

interface ToolRecord {
  name: string;
  label: string;
  platform: string;
  description: string;
  parameters: Record<string, LooseValue>;
}

/** 从 JSON Schema properties 提取参数摘要行 */
function paramRows(parameters: Record<string, LooseValue>) {
  const props: Record<string, LooseValue> = parameters?.properties ?? {};
  const required: string[] = parameters?.required ?? [];
  return Object.entries(props).map(([name, schema]) => ({
    name,
    type: schema?.type ?? 'any',
    required: required.includes(name),
    description: schema?.description ?? '',
  }));
}

/** 注册表实例（后端 DI 隔离的四个 ToolRegistryService，与 agentTools.getMany scope 对齐） */
const SCOPES = [
  { value: 'boss', label: '经营洞察工具' },
  { value: 'kf', label: '客服自助查询工具' },
  { value: 'staff', label: '员工端助手工具' },
  { value: 'mall', label: '商城导购工具' },
] as const;
type ToolScope = (typeof SCOPES)[number]['value'];

const SCOPE_DESCRIPTIONS: Record<ToolScope, string> = {
  boss: '「经营洞察助手」可调用的业务查询工具（代码定义，只读）。AI 回答经营问题前会先调用这些工具查真实数据；数据口径与后台对应页面一致（如销售概览与工作台同源）。',
  kf: '微信客服接待可调用的顾客本人自助查询工具（代码定义，只读）。顾客身份由系统从会话链路服务端绑定注入，AI 无法查询其他顾客数据。',
  staff:
    '员工端助手「小芬」可调用的工具（代码定义）。查库存/流转单经签名通道只读查一物一码，数据范围由服务端按登录身份解析；建任务为本地写操作，仅店长及以上、服务端按角色矩阵二次校验。',
  mall: '商城导购助手可调用的顾客本人自助查询工具（代码定义，只读）。顾客身份由会话链路服务端绑定注入；仅被动接待、不自动建单。',
};

/** 平台归属展示（与后端 AgentToolDef.platform 对齐） */
const PLATFORM_TAGS: Record<string, { label: string; color: string }> = {
  meiliclub: { label: '品牌商城', color: 'blue' },
  itemcode: { label: '一物一码', color: 'purple' },
};

export function AgentToolListPage() {
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<ToolScope>('boss');

  const tools = useQuery({
    queryKey: ['agentTools', 'getMany', scope, search],
    queryFn: () => trpc.agentTools.getMany.query({ scope, ...(search ? { search } : {}) }),
  });

  const columns: ColumnsType<ToolRecord> = useMemo(
    () => [
      {
        title: '工具',
        dataIndex: 'label',
        width: 160,
        render: (_, record) => (
          <Space direction="vertical" size={0}>
            <Typography.Text strong>{record.label}</Typography.Text>
            <Typography.Text code style={{ fontSize: 12 }}>
              {record.name}
            </Typography.Text>
          </Space>
        ),
      },
      {
        title: '平台',
        dataIndex: 'platform',
        width: 96,
        render: (_, record) => {
          const tag = PLATFORM_TAGS[record.platform] ?? {
            label: record.platform,
            color: 'default',
          };
          return <Tag color={tag.color}>{tag.label}</Tag>;
        },
      },
      {
        title: '用途说明',
        dataIndex: 'description',
      },
      {
        title: '参数',
        dataIndex: 'parameters',
        width: 120,
        render: (_, record) => {
          const rows = paramRows(record.parameters);
          return rows.length ? <Tag>{rows.length} 个参数</Tag> : <Tag>无参数</Tag>;
        },
      },
    ],
    [],
  );

  return (
    <Card
      title="工具清单"
      extra={
        <Space>
          <Segmented
            options={SCOPES.map((s) => ({ value: s.value as string, label: s.label }))}
            value={scope}
            onChange={(v) => setScope(v as ToolScope)}
          />
          <Input.Search
            placeholder="搜索工具名/用途"
            allowClear
            style={{ width: 220 }}
            onSearch={(v) => setSearch(v)}
          />
        </Space>
      }
    >
      <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
        {SCOPE_DESCRIPTIONS[scope]}
      </Typography.Paragraph>
      <Table<ToolRecord>
        rowKey="name"
        loading={tools.isLoading}
        dataSource={tools.data?.items ?? []}
        columns={columns}
        pagination={false}
        expandable={{
          expandedRowRender: (record) => {
            const rows = paramRows(record.parameters);
            if (!rows.length) {
              return <Typography.Text type="secondary">该工具无需参数</Typography.Text>;
            }
            return (
              <Table
                rowKey="name"
                size="small"
                pagination={false}
                dataSource={rows}
                columns={[
                  {
                    title: '参数名',
                    dataIndex: 'name',
                    width: 160,
                    render: (v) => <Typography.Text code>{v}</Typography.Text>,
                  },
                  { title: '类型', dataIndex: 'type', width: 100 },
                  {
                    title: '必填',
                    dataIndex: 'required',
                    width: 80,
                    render: (v: boolean) => (v ? <Tag color="orange">必填</Tag> : <Tag>可选</Tag>),
                  },
                  { title: '说明', dataIndex: 'description' },
                ]}
              />
            );
          },
        }}
      />
    </Card>
  );
}
