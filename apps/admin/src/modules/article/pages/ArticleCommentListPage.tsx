import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App as AntApp,
  Button,
  Card,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';

/** 评论管理（M5-N2，方案 §五 5.3）：顾客+员工两类评论统一管理——筛选/隐藏恢复/官方回复。 */
interface ArticleCommentRow {
  id: string;
  articleId: string;
  article?: { id: string; title: string } | null;
  authorType: 'USER' | 'STAFF' | 'ADMIN_OFFICIAL';
  authorName: string;
  authorRole?: string | null;
  storeName?: string | null;
  content: string;
  status: 'VISIBLE' | 'HIDDEN';
  likesCount: number;
  createdAt: string;
}

interface ArticleOption {
  id: string;
  title: string;
}

const AUTHOR_TYPE_META: Record<string, { color: string; label: string }> = {
  USER: { color: 'blue', label: '顾客' },
  STAFF: { color: 'green', label: '员工' },
  ADMIN_OFFICIAL: { color: 'gold', label: '官方' },
};

const PAGE_SIZE = 20;

export function ArticleCommentListPage() {
  const { message: messageApi } = AntApp.useApp();
  const [rows, setRows] = useState<ArticleCommentRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [articleId, setArticleId] = useState<string | undefined>();
  const [authorType, setAuthorType] = useState<string | undefined>();
  const [status, setStatus] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const [articles, setArticles] = useState<ArticleOption[]>([]);
  const [replyTarget, setReplyTarget] = useState<ArticleCommentRow | null>(null);
  const [replyContent, setReplyContent] = useState('');
  const [replySaving, setReplySaving] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const trpc = getTrpcClient();
      const res = (await trpc.article.comments.query({
        page,
        pageSize: PAGE_SIZE,
        ...(articleId ? { articleId } : {}),
        ...(authorType ? { authorType } : {}),
        ...(status ? { status } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
      })) as { items: ArticleCommentRow[]; total: number };
      setRows(res.items);
      setTotal(res.total);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [page, articleId, authorType, status, search]);

  useEffect(() => {
    void load();
  }, [load]);

  // 文章下拉（资讯管理范围内的文章，供按文章筛选与官方回复选文章）
  useEffect(() => {
    getTrpcClient()
      .article.getMany.query({ page: 1, pageSize: 100 })
      .then((res: unknown) => {
        const items = (res as { items?: ArticleOption[] })?.items ?? [];
        setArticles(items.map((a) => ({ id: a.id, title: a.title })));
      })
      .catch(() => undefined);
  }, []);

  const toggleStatus = useCallback(
    async (row: ArticleCommentRow) => {
      const next = row.status === 'VISIBLE' ? 'HIDDEN' : 'VISIBLE';
      const label = next === 'HIDDEN' ? '隐藏' : '恢复显示';
      setActingId(row.id);
      try {
        await getTrpcClient().article.setCommentStatus.mutate({ id: row.id, status: next });
        messageApi.success(`已${label}`);
        await load();
      } catch (e) {
        messageApi.error(e instanceof Error ? e.message : `${label}失败`);
      } finally {
        setActingId(null);
      }
    },
    [load, messageApi],
  );

  const submitReply = useCallback(async () => {
    if (!replyContent.trim() || !replyTarget) return;
    setReplySaving(true);
    try {
      await getTrpcClient().article.officialReply.mutate({
        articleId: replyTarget.articleId,
        content: replyContent.trim(),
      });
      messageApi.success('官方回复已发布');
      setReplyTarget(null);
      setReplyContent('');
      await load();
    } catch (e) {
      messageApi.error(e instanceof Error ? e.message : '官方回复失败');
    } finally {
      setReplySaving(false);
    }
  }, [replyContent, replyTarget, load, messageApi]);

  const columns: ColumnsType<ArticleCommentRow> = useMemo(
    () => [
      {
        title: '文章',
        dataIndex: 'article',
        key: 'article',
        width: 180,
        ellipsis: true,
        render: (_: unknown, row) => row.article?.title || '-',
      },
      {
        title: '作者',
        dataIndex: 'authorName',
        key: 'authorName',
        width: 160,
        render: (_: unknown, row) => {
          const meta = AUTHOR_TYPE_META[row.authorType];
          return (
            <Space size={4}>
              <Tag color={meta?.color}>{meta?.label ?? row.authorType}</Tag>
              <span>{row.authorName}</span>
            </Space>
          );
        },
      },
      {
        title: '角色/门店',
        key: 'role',
        width: 140,
        render: (_: unknown, row) =>
          [row.authorRole, row.storeName].filter(Boolean).join(' · ') || '-',
      },
      { title: '内容', dataIndex: 'content', key: 'content', ellipsis: true },
      {
        title: '状态',
        dataIndex: 'status',
        key: 'status',
        width: 90,
        render: (val: string) =>
          val === 'VISIBLE' ? <Tag color="success">显示中</Tag> : <Tag>已隐藏</Tag>,
      },
      { title: '点赞', dataIndex: 'likesCount', key: 'likesCount', width: 70 },
      {
        title: '时间',
        dataIndex: 'createdAt',
        key: 'createdAt',
        width: 150,
        render: (val: string) => dayjs(val).format('YYYY-MM-DD HH:mm'),
      },
      {
        title: '操作',
        key: 'actions',
        width: 190,
        render: (_: unknown, row) => (
          <Space size="small">
            <Button
              size="small"
              type="link"
              loading={actingId === row.id}
              onClick={() => toggleStatus(row)}
            >
              {row.status === 'VISIBLE' ? '隐藏' : '恢复'}
            </Button>
            {row.status === 'VISIBLE' && (
              <Tooltip title="以「罗丽芬总部」身份回复本文">
                <Button
                  size="small"
                  type="link"
                  onClick={() => {
                    setReplyTarget(row);
                    setReplyContent('');
                  }}
                >
                  官方回复
                </Button>
              </Tooltip>
            )}
          </Space>
        ),
      },
    ],
    [actingId, toggleStatus],
  );

  return (
    <Card
      title="评论管理"
      extra={
        <Space wrap>
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="按文章筛选"
            style={{ width: 220 }}
            value={articleId}
            onChange={(v) => {
              setPage(1);
              setArticleId(v);
            }}
            options={articles.map((a) => ({ value: a.id, label: a.title }))}
          />
          <Select
            allowClear
            placeholder="作者类型"
            style={{ width: 120 }}
            value={authorType}
            onChange={(v) => {
              setPage(1);
              setAuthorType(v);
            }}
            options={Object.entries(AUTHOR_TYPE_META).map(([value, m]) => ({
              value,
              label: m.label,
            }))}
          />
          <Select
            allowClear
            placeholder="状态"
            style={{ width: 110 }}
            value={status}
            onChange={(v) => {
              setPage(1);
              setStatus(v);
            }}
            options={[
              { value: 'VISIBLE', label: '显示中' },
              { value: 'HIDDEN', label: '已隐藏' },
            ]}
          />
          <Input.Search
            placeholder="搜内容/作者"
            style={{ width: 200 }}
            onSearch={(v) => {
              setPage(1);
              setSearch(v);
            }}
          />
        </Space>
      }
    >
      {loadError && (
        <Typography.Paragraph type="danger">加载失败：{loadError}</Typography.Paragraph>
      )}
      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={rows ?? []}
        pagination={{
          current: page,
          pageSize: PAGE_SIZE,
          total,
          showSizeChanger: false,
          showTotal: (t) => `共 ${t} 条`,
          onChange: setPage,
        }}
      />
      <Modal
        title={replyTarget ? `官方回复（${replyTarget.article?.title ?? '该文章'}）` : '官方回复'}
        open={!!replyTarget}
        confirmLoading={replySaving}
        onOk={submitReply}
        onCancel={() => setReplyTarget(null)}
        okText="发布回复"
        okButtonProps={{ disabled: !replyContent.trim() }}
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
          以「罗丽芬总部」官方身份在评论区发布回复（金标标识展示）。
        </Typography.Paragraph>
        {replyTarget && (
          <Typography.Paragraph style={{ background: '#f5f5f5', padding: 8, borderRadius: 4 }}>
            回应：{replyTarget.authorName}：{replyTarget.content}
          </Typography.Paragraph>
        )}
        <Input.TextArea
          rows={4}
          maxLength={500}
          showCount
          placeholder="输入官方回复内容"
          value={replyContent}
          onChange={(e) => setReplyContent(e.target.value)}
        />
      </Modal>
    </Card>
  );
}
