import { useState } from 'react';
import { Alert, Space, Button, message, Popconfirm, Tag } from 'antd';
import { FileTextOutlined, FolderOpenOutlined, ReloadOutlined } from '@ant-design/icons';
import type { ColumnType } from 'antd/es/table';
import { useInvalidate, useUpdate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import type { FilterFieldConfig } from '../../../shared/components/StandardListPage';
import { KnowledgeForm } from '../components/KnowledgeForm';
import { KnowledgeImportModal } from '../components/KnowledgeImportModal';
import { KnowledgeDocImportModal } from '../components/KnowledgeDocImportModal';
import { KnowledgeDocDrawer } from '../components/KnowledgeDocDrawer';
import { KnowledgeStatusTag, KnowledgeTypeTag } from '../components/KnowledgeStatusTag';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

interface KnowledgeRecord {
  id: string;
  nodeType: string;
  title: string;
  content: string;
  status: string;
  sort: number;
  docId?: string | null;
  confidence?: number | null;
  embeddingModel?: string | null;
  embeddingDim?: number | null;
  updatedAt: string;
  [key: string]: unknown;
}

interface KnowledgeDocRow {
  id: string;
  fileName: string;
  status: string;
  [key: string]: unknown;
}

const columns: ColumnType<KnowledgeRecord>[] = [
  {
    title: '类型',
    dataIndex: 'nodeType',
    key: 'nodeType',
    width: 80,
    render: (val: string) => <KnowledgeTypeTag nodeType={val} />,
  },
  { title: '标题', dataIndex: 'title', key: 'title', width: 220 },
  {
    title: '内容',
    dataIndex: 'content',
    key: 'content',
    ellipsis: true,
    render: (val: string) => (val || '').slice(0, 40),
  },
  {
    title: '来源',
    dataIndex: 'docId',
    key: 'docId',
    width: 120,
    render: (val?: string | null, record?: KnowledgeRecord) =>
      val ? (
        <Tag color="geekblue" title={`来源：导入文档提炼（置信度 ${record?.confidence ?? '?'}）`}>
          AI 提炼{typeof record?.confidence === 'number' ? ` ${record.confidence.toFixed(2)}` : ''}
        </Tag>
      ) : (
        <span style={{ color: '#d9d9d9' }} title="手工创建 / Markdown 导入">
          手工
        </span>
      ),
  },
  {
    title: '向量',
    dataIndex: 'embeddingModel',
    key: 'embeddingModel',
    width: 120,
    render: (val?: string | null, record?: KnowledgeRecord) =>
      val ? (
        <Tag color="green" title={`已向量化：${val} · ${record?.embeddingDim ?? '?'} 维`}>
          {val}
          {record?.embeddingDim ? `·${record.embeddingDim}` : ''}
        </Tag>
      ) : (
        <span title="未向量化（点击「重建向量索引」生成）" style={{ color: '#d9d9d9' }}>
          —
        </span>
      ),
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 80,
    render: (val: string) => <KnowledgeStatusTag status={val} />,
  },
  { title: '排序', dataIndex: 'sort', key: 'sort', width: 60 },
];

export function KnowledgeListPage() {
  const { mutate: updateNode } = useUpdate();
  const invalidate = useInvalidate();
  const trpcClient = getTrpcClient() as LooseValue;
  const [importOpen, setImportOpen] = useState(false);
  const [docImportOpen, setDocImportOpen] = useState(false);
  const [docDrawerOpen, setDocDrawerOpen] = useState(false);
  // 「查看条目」跳转的来源文档筛选（key 重挂载使 defaultFilters 生效）
  const [docFilter, setDocFilter] = useState<KnowledgeDocRow | null>(null);

  const rebuildIndex = () => {
    trpcClient.knowledge.rebuildIndex
      .mutate()
      .then((r: { total: number; embedded: number; failed: number }) => {
        invalidate({ resource: 'knowledge', invalidates: ['list'] });
        if (r.failed > 0) {
          message.warning(`重建完成：成功 ${r.embedded} / 失败 ${r.failed}（共 ${r.total} 条）`);
        } else {
          message.success(`重建完成：${r.embedded}/${r.total} 条已向量化`);
        }
      })
      .catch((e) => message.error(`重建失败：${e?.message ?? e}`));
  };

  const filterFields: FilterFieldConfig[] = [
    {
      field: 'nodeType',
      type: 'select',
      placeholder: '类型',
      options: [
        { value: 'ENTITY', label: '实体' },
        { value: 'POLICY', label: '政策' },
        { value: 'RECO', label: '推荐' },
      ],
    },
    {
      field: 'status',
      type: 'select',
      placeholder: '状态',
      options: [
        { value: 'DRAFT', label: '草稿' },
        { value: 'ACTIVE', label: '启用' },
        { value: 'ARCHIVED', label: '停用' },
      ],
    },
    ...(docFilter
      ? [
          {
            field: 'docId',
            type: 'select' as const,
            placeholder: '来源文档',
            options: [{ value: docFilter.id, label: docFilter.fileName }],
          },
        ]
      : []),
  ];

  return (
    <>
      {docFilter && (
        <Alert
          style={{ marginBottom: 12 }}
          type="info"
          showIcon
          message={`正在显示文档「${docFilter.fileName}」提炼的条目`}
          closable
          onClose={() => setDocFilter(null)}
        />
      )}
      <StandardListPage<KnowledgeRecord>
        key={docFilter?.id ?? 'all'}
        resource="knowledge"
        title="知识库"
        columns={columns}
        formComponent={KnowledgeForm}
        formWidth={720}
        showDefaultRowActions
        searchFields={[{ field: 'search', placeholder: '搜索标题/内容' }]}
        filterFields={filterFields}
        defaultFilters={docFilter ? { docId: docFilter.id } : undefined}
        permissions={{
          create: 'knowledge:create',
          update: 'knowledge:update',
          delete: 'knowledge:delete',
        }}
        renderRowActions={(record) => (
          <Space size="small">
            {record.status === 'DRAFT' && (
              <Button
                size="small"
                type="link"
                onClick={() =>
                  updateNode(
                    {
                      resource: 'knowledge',
                      id: record.id,
                      meta: { action: 'update' },
                      values: { status: 'ACTIVE' },
                    },
                    { onSuccess: () => message.success('已启用，条目进入检索') },
                  )
                }
              >
                启用
              </Button>
            )}
            {record.status === 'ACTIVE' && (
              <Button
                size="small"
                type="link"
                onClick={() =>
                  updateNode(
                    {
                      resource: 'knowledge',
                      id: record.id,
                      meta: { action: 'update' },
                      values: { status: 'ARCHIVED' },
                    },
                    { onSuccess: () => message.success('已停用，条目退出检索') },
                  )
                }
              >
                停用
              </Button>
            )}
          </Space>
        )}
        specialActions={
          <Space>
            <Button icon={<FileTextOutlined />} onClick={() => setDocImportOpen(true)}>
              导入文档
            </Button>
            <Button icon={<FolderOpenOutlined />} onClick={() => setDocDrawerOpen(true)}>
              文档管理
            </Button>
            <Button onClick={() => setImportOpen(true)}>Markdown 导入</Button>
            <Popconfirm
              title="重建向量索引"
              description="对全部启用条目重新生成向量（更换 Embedding 模型后使用）"
              onConfirm={rebuildIndex}
            >
              <Button icon={<ReloadOutlined />}>重建向量索引</Button>
            </Popconfirm>
          </Space>
        }
      />
      <KnowledgeImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => invalidate({ resource: 'knowledge', invalidates: ['list'] })}
      />
      <KnowledgeDocImportModal
        open={docImportOpen}
        onClose={() => setDocImportOpen(false)}
        onImported={() => invalidate({ resource: 'knowledge', invalidates: ['list'] })}
      />
      <KnowledgeDocDrawer
        open={docDrawerOpen}
        onClose={() => setDocDrawerOpen(false)}
        onViewNodes={(doc) => {
          setDocFilter(doc);
          setDocDrawerOpen(false);
        }}
      />
    </>
  );
}
