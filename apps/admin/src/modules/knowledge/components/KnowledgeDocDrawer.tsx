import { useCallback, useEffect, useState } from 'react';
import {
  App as AntApp,
  Button,
  Drawer,
  Popconfirm,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReloadOutlined } from '@ant-design/icons';
import { KnowledgeDocStatusTag } from './KnowledgeStatusTag';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

const { Text } = Typography;

interface KnowledgeDocRow {
  id: string;
  fileName: string;
  status: string;
  segmentCount: number;
  extractedCount: number;
  publishedCount: number;
  draftCount: number;
  truncated: boolean;
  parseError: string | null;
  extractError: string | null;
  createdAt: string;
  [key: string]: unknown;
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** 跳主列表按 docId 筛选该文档的条目 */
  onViewNodes: (doc: KnowledgeDocRow) => void;
}

/**
 * 知识文档管理抽屉（F5.1）：状态徽标 / 三计数 / truncated 黄标 / 零产出灰标；
 * 行操作：重试（FAILED/PARTIAL）、删除（级联软删弹窗显示条数）、查看条目。
 */
export function KnowledgeDocDrawer({ open, onClose, onViewNodes }: Props) {
  const { message } = AntApp.useApp();
  const trpcClient = getTrpcClient() as LooseValue;
  const [rows, setRows] = useState<KnowledgeDocRow[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = (await trpcClient.knowledgeDoc.getMany.query({ limit: 100 })) as {
        items: KnowledgeDocRow[];
      };
      setRows(r.items);
    } catch (e) {
      message.error(`加载文档列表失败：${(e as Error)?.message ?? e}`);
    } finally {
      setLoading(false);
    }
  }, [trpcClient, message]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  // 处理中的文档 5s 轮询刷新（后台异步推进状态）
  useEffect(() => {
    if (!open) return;
    const hasRunning = rows.some((r) => ['UPLOADED', 'PARSING', 'EXTRACTING'].includes(r.status));
    if (!hasRunning) return;
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [open, rows, load]);

  const retry = async (row: KnowledgeDocRow) => {
    try {
      await trpcClient.knowledgeDoc.retry.mutate({ id: row.id });
      message.success(`${row.fileName}：已重新提交处理`);
      void load();
    } catch (e) {
      message.error(`重试失败：${(e as Error)?.message ?? e}`);
    }
  };

  const remove = async (row: KnowledgeDocRow) => {
    try {
      const r = (await trpcClient.knowledgeDoc.delete.mutate({ id: row.id })) as {
        removedNodes: number;
      };
      message.success(`已删除文档及其 ${r.removedNodes} 条知识条目`);
      void load();
    } catch (e) {
      message.error(`删除失败：${(e as Error)?.message ?? e}`);
    }
  };

  const columns: ColumnsType<KnowledgeDocRow> = [
    {
      title: '文档',
      dataIndex: 'fileName',
      key: 'fileName',
      ellipsis: true,
      render: (val: string, row) => (
        <Tooltip title={row.parseError ?? row.extractError ?? val}>
          <Space size={4}>
            <span>{val}</span>
            {row.truncated && (
              <Tag color="orange" title="超出单文档段数上限，仅处理了前若干段；建议拆分后分次导入">
                截断
              </Tag>
            )}
            {row.status === 'DONE' && row.extractedCount === 0 && (
              <Tag title="文档解析成功但未提炼出条目（目录页/宣传册类内容属正常）">零产出</Tag>
            )}
          </Space>
        </Tooltip>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 96,
      render: (val: string) => <KnowledgeDocStatusTag status={val} />,
    },
    {
      title: '条目（发布/草稿）',
      key: 'counts',
      width: 120,
      render: (_: unknown, row) => (
        <Text type="secondary">
          {row.publishedCount}/{row.draftCount}
          {row.segmentCount > 0 ? `（${row.segmentCount} 段）` : ''}
        </Text>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 190,
      render: (_: unknown, row) => (
        <Space size="small">
          {(row.status === 'FAILED' || row.status === 'PARTIAL') && (
            <Button size="small" type="link" onClick={() => void retry(row)}>
              重试
            </Button>
          )}
          <Button size="small" type="link" onClick={() => onViewNodes(row)}>
            查看条目
          </Button>
          <Popconfirm
            title="删除文档"
            description={`将级联删除该文档提炼的全部知识条目（含已发布），条目退出检索。确定删除？`}
            okButtonProps={{ danger: true }}
            onConfirm={() => void remove(row)}
          >
            <Button size="small" type="link" danger>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Drawer
      title="导入文档管理"
      open={open}
      onClose={onClose}
      width={760}
      extra={
        <Button icon={<ReloadOutlined />} size="small" onClick={() => void load()}>
          刷新
        </Button>
      }
    >
      <Table<KnowledgeDocRow>
        rowKey="id"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={rows}
        pagination={false}
        locale={{ emptyText: '还没有导入过文档。点击「导入文档」上传 PDF/Word/Excel/MD 文件' }}
      />
    </Drawer>
  );
}
