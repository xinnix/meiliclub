import { Space, Button, message } from 'antd';
import type { ColumnType } from 'antd/es/table';
import dayjs from 'dayjs';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { useUpdate } from '@refinedev/core';
import { ArticleForm } from '../components/ArticleForm';
import { ArticleStatusTag } from '../components/ArticleStatusTag';

interface ArticleRecord {
  id: string;
  title: string;
  category?: string;
  audience?: string;
  displayType?: string;
  status: string;
  isPinned: boolean;
  isPopup: boolean;
  viewCount: number;
  publishedAt?: string;
  sort: number;
  [key: string]: unknown;
}

const audienceLabels: Record<string, string> = {
  CUSTOMER: '顾客端',
  STAFF: '员工端',
  BOTH: '双端',
};

const audienceFilterOptions = [
  { value: 'CUSTOMER', label: '顾客端' },
  { value: 'STAFF', label: '员工端' },
  { value: 'BOTH', label: '双端' },
];

const displayTypeLabels: Record<string, string> = {
  NORMAL: '普通',
  BANNER: '头图',
  POPUP: '弹窗',
};

const displayTypeFilterOptions = [
  { value: 'NORMAL', label: '普通' },
  { value: 'BANNER', label: '头图' },
  { value: 'POPUP', label: '弹窗' },
];

const columns: ColumnType<ArticleRecord>[] = [
  { title: '标题', dataIndex: 'title', key: 'title', width: 260 },
  {
    title: '分类',
    dataIndex: 'category',
    key: 'category',
    width: 110,
    render: (val: string) => val || '-',
  },
  {
    title: '受众',
    dataIndex: 'audience',
    key: 'audience',
    width: 80,
    render: (val: string) => audienceLabels[val] || '-',
  },
  {
    title: '展示类型',
    dataIndex: 'displayType',
    key: 'displayType',
    width: 90,
    render: (val: string) => displayTypeLabels[val] || '普通',
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 90,
    render: (val: string) => <ArticleStatusTag status={val} />,
  },
  {
    title: '置顶',
    dataIndex: 'isPinned',
    key: 'isPinned',
    width: 70,
    render: (val: boolean) => (val ? '置顶' : '-'),
  },
  {
    title: '弹窗',
    dataIndex: 'isPopup',
    key: 'isPopup',
    width: 70,
    render: (val: boolean) => (val ? '是' : '-'),
  },
  { title: '浏览量', dataIndex: 'viewCount', key: 'viewCount', width: 80 },
  {
    title: '发布时间',
    dataIndex: 'publishedAt',
    key: 'publishedAt',
    width: 120,
    render: (val: string) => (val ? dayjs(val).format('YYYY-MM-DD') : '-'),
  },
  { title: '排序', dataIndex: 'sort', key: 'sort', width: 60 },
];

export function ArticleListPage() {
  const { mutate: updateArticle } = useUpdate();

  return (
    <StandardListPage<ArticleRecord>
      resource="article"
      title="资讯管理"
      columns={columns}
      formComponent={ArticleForm}
      formWidth={900}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索标题/分类' }]}
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          options: [
            { value: 'DRAFT', label: '草稿' },
            { value: 'PUBLISHED', label: '已发布' },
            { value: 'OFFLINE', label: '已下线' },
          ],
        },
        {
          field: 'audience',
          type: 'select',
          placeholder: '受众',
          options: audienceFilterOptions,
        },
        {
          field: 'displayType',
          type: 'select',
          placeholder: '展示类型',
          options: displayTypeFilterOptions,
        },
      ]}
      permissions={{
        create: 'article:create',
        update: 'article:update',
        delete: 'article:delete',
      }}
      renderRowActions={(record) => (
        <Space size="small">
          {record.status !== 'PUBLISHED' && (
            <Button
              size="small"
              type="link"
              onClick={() =>
                updateArticle(
                  {
                    resource: 'article',
                    id: record.id,
                    meta: { action: 'update' },
                    values: { status: 'PUBLISHED' },
                  },
                  { onSuccess: () => message.success('文章已发布') },
                )
              }
            >
              发布
            </Button>
          )}
          {record.status === 'PUBLISHED' && (
            <Button
              size="small"
              type="link"
              onClick={() =>
                updateArticle(
                  {
                    resource: 'article',
                    id: record.id,
                    meta: { action: 'update' },
                    values: { status: 'OFFLINE' },
                  },
                  { onSuccess: () => message.success('文章已下线') },
                )
              }
            >
              下线
            </Button>
          )}
        </Space>
      )}
    />
  );
}
