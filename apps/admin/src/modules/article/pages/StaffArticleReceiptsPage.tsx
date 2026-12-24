import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { ADMIN_BRAND_COLORS } from '../../../shared/theme/adminTheme';

interface StaffReadStatRow {
  articleId: string;
  title: string;
  category: string | null;
  audience: string | null;
  status: string | null;
  publishedAt: string | null;
  readCount: number;
  lastReadAt: string | null;
}

interface StaffReadRecordRow {
  id: string;
  articleId: string;
  staffAccountId: string;
  readAt: string;
  article: {
    id: string;
    title: string;
    category: string | null;
    audience: string | null;
    status: string | null;
  };
  staffAccount: {
    id: string;
    name: string;
    scope: string;
    dealerName: string;
    staffExtId: number;
  };
}

interface StaffReadsResponse {
  articleStats: StaffReadStatRow[];
  items: StaffReadRecordRow[];
  total: number;
  page: number;
  pageSize: number;
}

interface StaffContentReceiptRow {
  id: string;
  contentTaskId: string;
  staffAccountId: string;
  status: 'ALLOCATED' | 'REMIXED' | 'PUBLISHED';
  hasRemix: boolean;
  publishedPlatforms: string[];
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  contentTask: {
    id: string;
    title: string;
    channel: string;
    contentType: string;
    status: string;
    staffDispatchedAt: string | null;
  };
  staffAccount: {
    id: string;
    name: string;
    scope: string;
    dealerName: string;
    staffExtId: number;
  };
}

interface StaffContentReceiptsResponse {
  summary: {
    totalCount: number;
    allocatedCount: number;
    remixedCount: number;
    publishedCount: number;
  };
  items: StaffContentReceiptRow[];
  total: number;
  page: number;
  pageSize: number;
}

const AUDIENCE_LABELS: Record<string, { label: string; color: string }> = {
  CUSTOMER: { label: '仅顾客', color: 'blue' },
  STAFF: { label: '仅员工', color: 'purple' },
  BOTH: { label: '全员可见', color: 'green' },
};

const RECEIPT_STATUS_META: Record<string, { label: string; color: string }> = {
  ALLOCATED: { label: '已派达', color: 'default' },
  REMIXED: { label: '已一键成稿', color: 'processing' },
  PUBLISHED: { label: '已回填发布', color: 'success' },
};

const PLATFORM_LABELS: Record<string, { label: string; color: string }> = {
  WECOM_MOMENT: { label: '企微朋友圈', color: 'green' },
  XIAOHONGSHU: { label: '小红书', color: 'red' },
  DOUYIN: { label: '抖音', color: 'geekblue' },
};

function StaffArticleReadsView() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [articleId, setArticleId] = useState<string | undefined>();
  const [keywordInput, setKeywordInput] = useState('');
  const [keyword, setKeyword] = useState('');

  const query = useQuery<StaffReadsResponse>({
    queryKey: ['staff-article-reads', page, pageSize, articleId, keyword],
    queryFn: () =>
      getTrpcClient().article.staffReads.query({
        page,
        pageSize,
        ...(articleId ? { articleId } : {}),
        ...(keyword ? { keyword } : {}),
      }),
  });

  const statsColumns: ColumnsType<StaffReadStatRow> = [
    {
      title: '资讯文章',
      dataIndex: 'title',
      key: 'title',
      ellipsis: true,
    },
    {
      title: '受众',
      dataIndex: 'audience',
      key: 'audience',
      width: 100,
      render: (val: string | null) => {
        const meta = val ? AUDIENCE_LABELS[val] : null;
        return meta ? <Tag color={meta.color}>{meta.label}</Tag> : '—';
      },
    },
    {
      title: '分类',
      dataIndex: 'category',
      key: 'category',
      width: 110,
      render: (val: string | null) => val || '—',
    },
    {
      title: '已读人数',
      dataIndex: 'readCount',
      key: 'readCount',
      width: 100,
      render: (val: number) => (
        <Typography.Text strong style={{ color: ADMIN_BRAND_COLORS.primary }}>
          {val} 人
        </Typography.Text>
      ),
    },
    {
      title: '最近阅读',
      dataIndex: 'lastReadAt',
      key: 'lastReadAt',
      width: 155,
      render: (val: string | null) => (val ? dayjs(val).format('YYYY-MM-DD HH:mm') : '—'),
    },
    {
      title: '操作',
      key: 'ops',
      width: 100,
      render: (_, row) => (
        <Button
          type="link"
          size="small"
          onClick={() => {
            setArticleId(articleId === row.articleId ? undefined : row.articleId);
            setPage(1);
          }}
        >
          {articleId === row.articleId ? '取消筛选' : '只看此文'}
        </Button>
      ),
    },
  ];

  const detailColumns: ColumnsType<StaffReadRecordRow> = [
    {
      title: '阅读时间',
      dataIndex: 'readAt',
      key: 'readAt',
      width: 160,
      render: (val: string) => dayjs(val).format('YYYY-MM-DD HH:mm:ss'),
    },
    {
      title: '资讯文章',
      key: 'article',
      ellipsis: true,
      render: (_, row) => row.article?.title ?? row.articleId,
    },
    {
      title: '阅读员工',
      key: 'staff',
      width: 190,
      render: (_, row) => (
        <Space size={4}>
          <span style={{ fontWeight: 500 }}>{row.staffAccount.name}</span>
          <Tag style={{ marginInlineEnd: 0 }}>{row.staffAccount.scope}</Tag>
        </Space>
      ),
    },
    {
      title: '所属门店 / 经销商',
      key: 'dealer',
      width: 200,
      render: (_, row) => row.staffAccount.dealerName || '—',
    },
  ];

  const stats = query.data?.articleStats ?? [];

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card
        size="small"
        title="各文章员工阅读汇总"
        extra={
          articleId && (
            <Button
              size="small"
              onClick={() => {
                setArticleId(undefined);
                setPage(1);
              }}
            >
              清除文章筛选
            </Button>
          )
        }
      >
        <Table<StaffReadStatRow>
          rowKey="articleId"
          size="small"
          loading={query.isLoading}
          columns={statsColumns}
          dataSource={stats}
          pagination={{ pageSize: 5, hideOnSinglePage: true }}
        />
      </Card>

      <Card
        size="small"
        title="最近员工阅读明细"
        extra={
          <Space wrap>
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="按文章筛选"
              style={{ width: 220 }}
              value={articleId}
              options={stats.map((s) => ({ value: s.articleId, label: s.title }))}
              onChange={(v) => {
                setArticleId(v);
                setPage(1);
              }}
            />
            <Input.Search
              allowClear
              placeholder="搜文章标题 / 员工 / 门店"
              style={{ width: 220 }}
              value={keywordInput}
              onChange={(e) => {
                setKeywordInput(e.target.value);
                if (!e.target.value) {
                  setKeyword('');
                  setPage(1);
                }
              }}
              onSearch={(v) => {
                setKeyword(v.trim());
                setPage(1);
              }}
            />
          </Space>
        }
      >
        {query.isError && (
          <Alert
            type="error"
            showIcon
            style={{ marginBottom: 12 }}
            message="加载资讯阅读记录失败"
            description={query.error instanceof Error ? query.error.message : '请稍后重试'}
          />
        )}
        <Table<StaffReadRecordRow>
          rowKey="id"
          size="small"
          loading={query.isLoading}
          columns={detailColumns}
          dataSource={query.data?.items ?? []}
          pagination={{
            current: page,
            pageSize,
            total: query.data?.total ?? 0,
            showSizeChanger: true,
            showTotal: (t) => `共 ${t} 条阅读记录`,
            onChange: (p, ps) => {
              setPage(p);
              if (ps !== pageSize) {
                setPageSize(ps);
                setPage(1);
              }
            },
          }}
        />
      </Card>
    </Space>
  );
}

function StaffContentReceiptsView() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [status, setStatus] = useState<'ALLOCATED' | 'REMIXED' | 'PUBLISHED' | undefined>();
  const [keywordInput, setKeywordInput] = useState('');
  const [keyword, setKeyword] = useState('');

  const query = useQuery<StaffContentReceiptsResponse>({
    queryKey: ['staff-content-receipts', page, pageSize, status, keyword],
    queryFn: () =>
      getTrpcClient().article.staffContentReceipts.query({
        page,
        pageSize,
        ...(status ? { status } : {}),
        ...(keyword ? { keyword } : {}),
      }),
  });

  const summary = query.data?.summary;

  const columns: ColumnsType<StaffContentReceiptRow> = [
    {
      title: '派发内容任务',
      key: 'task',
      width: 240,
      ellipsis: true,
      render: (_, row) => (
        <div>
          <div style={{ fontWeight: 500 }}>{row.contentTask.title}</div>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            渠道 {row.contentTask.channel} ·{' '}
            {row.contentTask.staffDispatchedAt
              ? `派发于 ${dayjs(row.contentTask.staffDispatchedAt).format('MM-DD HH:mm')}`
              : '未记派发时间'}
          </Typography.Text>
        </div>
      ),
    },
    {
      title: '签收员工',
      key: 'staff',
      width: 190,
      render: (_, row) => (
        <div>
          <Space size={4}>
            <span style={{ fontWeight: 500 }}>{row.staffAccount.name}</span>
            <Tag style={{ marginInlineEnd: 0 }}>{row.staffAccount.scope}</Tag>
          </Space>
          <div style={{ fontSize: 12, color: '#8c8c8c' }}>{row.staffAccount.dealerName}</div>
        </div>
      ),
    },
    {
      title: '回执状态',
      dataIndex: 'status',
      key: 'status',
      width: 120,
      render: (val: string) => {
        const meta = RECEIPT_STATUS_META[val] ?? { label: val, color: 'default' };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '一键成稿',
      dataIndex: 'hasRemix',
      key: 'hasRemix',
      width: 95,
      render: (hasRemix: boolean) =>
        hasRemix ? (
          <Tag color="purple">已生成</Tag>
        ) : (
          <Typography.Text type="secondary">否</Typography.Text>
        ),
    },
    {
      title: '已转发平台',
      dataIndex: 'publishedPlatforms',
      key: 'publishedPlatforms',
      width: 210,
      render: (platforms: string[]) =>
        platforms.length > 0 ? (
          <Space size={4} wrap>
            {platforms.map((p) => {
              const meta = PLATFORM_LABELS[p] ?? { label: p, color: 'default' };
              return (
                <Tag key={p} color={meta.color} style={{ marginInlineEnd: 0 }}>
                  {meta.label}
                </Tag>
              );
            })}
          </Space>
        ) : (
          <Typography.Text type="secondary">尚未回填</Typography.Text>
        ),
    },
    {
      title: '最近回填发布',
      dataIndex: 'publishedAt',
      key: 'publishedAt',
      width: 155,
      render: (val: string | null) => (val ? dayjs(val).format('YYYY-MM-DD HH:mm') : '—'),
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 155,
      render: (val: string) => dayjs(val).format('YYYY-MM-DD HH:mm'),
    },
  ];

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Row gutter={12}>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic title="总回执数" value={summary?.totalCount ?? 0} />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic title="已派达待发" value={summary?.allocatedCount ?? 0} />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic
              title="已一键成稿"
              value={summary?.remixedCount ?? 0}
              valueStyle={{ color: ADMIN_BRAND_COLORS.primary }}
            />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic
              title="已回填发布"
              value={summary?.publishedCount ?? 0}
              valueStyle={{ color: '#52c41a' }}
            />
          </Card>
        </Col>
      </Row>

      <Space wrap>
        <Select
          allowClear
          placeholder="回执状态"
          style={{ width: 150 }}
          value={status}
          options={Object.entries(RECEIPT_STATUS_META).map(([value, m]) => ({
            value,
            label: m.label,
          }))}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        />
        <Input.Search
          allowClear
          placeholder="搜内容任务标题 / 员工 / 门店"
          style={{ width: 250 }}
          value={keywordInput}
          onChange={(e) => {
            setKeywordInput(e.target.value);
            if (!e.target.value) {
              setKeyword('');
              setPage(1);
            }
          }}
          onSearch={(v) => {
            setKeyword(v.trim());
            setPage(1);
          }}
        />
      </Space>

      {query.isError && (
        <Alert
          type="error"
          showIcon
          message="加载内容转发回执失败"
          description={query.error instanceof Error ? query.error.message : '请稍后重试'}
        />
      )}

      <Table<StaffContentReceiptRow>
        rowKey="id"
        loading={query.isLoading}
        columns={columns}
        dataSource={query.data?.items ?? []}
        scroll={{ x: 1120 }}
        pagination={{
          current: page,
          pageSize,
          total: query.data?.total ?? 0,
          showSizeChanger: true,
          showTotal: (t) => `共 ${t} 条回执记录`,
          onChange: (p, ps) => {
            setPage(p);
            if (ps !== pageSize) {
              setPageSize(ps);
              setPage(1);
            }
          },
        }}
      />
    </Space>
  );
}

/**
 * 资讯与护肤内容 第 4 Tab：员工阅读与回执（?tab=staff-receipts，Phase 3 盲区 3B）。
 */
export function StaffArticleReceiptsPage() {
  const [subView, setSubView] = useState<'reads' | 'receipts'>('reads');

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <Segmented
          value={subView}
          onChange={(v) => setSubView(v as 'reads' | 'receipts')}
          options={[
            { label: '资讯阅读统计', value: 'reads' },
            { label: '内容转发回执', value: 'receipts' },
          ]}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          追踪总部资讯在员工端的阅读触达，以及营销内容派发后的成稿与转发回填
        </Typography.Text>
      </div>

      {subView === 'reads' ? <StaffArticleReadsView /> : <StaffContentReceiptsView />}
    </Space>
  );
}
