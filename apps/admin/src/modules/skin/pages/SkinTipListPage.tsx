import { Space, Button, Tag, Typography, message } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useUpdate } from '@refinedev/core';
import type { SkinTipSeason } from '@meiliclub/shared';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { SkinTipForm } from '../components/SkinTipForm';

interface SkinTipRecord {
  id: string;
  content: string;
  skinTypes?: string[];
  seasons?: string[];
  tags?: string[];
  status: string;
  sort: number;
  createdAt: string;
  [key: string]: unknown;
}

const SEASON_LABELS: Record<SkinTipSeason, string> = {
  SPRING: '春',
  SUMMER: '夏',
  AUTUMN: '秋',
  WINTER: '冬',
};

const columns: ColumnType<SkinTipRecord>[] = [
  {
    title: '内容',
    dataIndex: 'content',
    key: 'content',
    width: 320,
    render: (val: string) => (
      <Typography.Text ellipsis={{ tooltip: val }} style={{ maxWidth: 300 }}>
        {val}
      </Typography.Text>
    ),
  },
  {
    title: '肤质',
    dataIndex: 'skinTypes',
    key: 'skinTypes',
    width: 160,
    render: (val: string[] | null) =>
      val?.length ? (
        <Space size={4} wrap>
          {val.map((s) => (
            <Tag key={s} color="blue">
              {s}
            </Tag>
          ))}
        </Space>
      ) : (
        '通用'
      ),
  },
  {
    title: '季节',
    dataIndex: 'seasons',
    key: 'seasons',
    width: 120,
    render: (val: string[] | null) =>
      val?.length ? val.map((s) => SEASON_LABELS[s as SkinTipSeason] ?? s).join('/') : '全年',
  },
  {
    title: '标签',
    dataIndex: 'tags',
    key: 'tags',
    width: 200,
    render: (val: string[] | null) =>
      val?.length ? (
        <Space size={4} wrap>
          {val.map((t) => (
            <Tag key={t} color="orange">
              {t}
            </Tag>
          ))}
        </Space>
      ) : (
        '-'
      ),
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 90,
    render: (val: string) => {
      if (val === 'ACTIVE') return <Tag color="green">已上架</Tag>;
      if (val === 'DRAFT') return <Tag>草稿</Tag>;
      return <Tag color="default">已下架</Tag>;
    },
  },
  { title: '排序', dataIndex: 'sort', key: 'sort', width: 70 },
];

export function SkinTipListPage() {
  const { mutate: updateItem } = useUpdate();

  const setStatus = (record: SkinTipRecord, status: string, successMsg: string) =>
    updateItem(
      {
        resource: 'skinTip',
        id: record.id,
        meta: { action: 'update' },
        values: { status },
      },
      { onSuccess: () => message.success(successMsg) },
    );

  return (
    <StandardListPage<SkinTipRecord>
      resource="skinTip"
      title="护肤 Tips"
      columns={columns}
      formComponent={SkinTipForm}
      formWidth={680}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索内容' }]}
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          options: [
            { value: 'ACTIVE', label: '已上架' },
            { value: 'DRAFT', label: '草稿' },
            { value: 'ARCHIVED', label: '已下架' },
          ],
        },
      ]}
      permissions={{
        create: 'skinTip:create',
        update: 'skinTip:update',
        delete: 'skinTip:delete',
      }}
      renderRowActions={(record) => (
        <Space size="small">
          {record.status !== 'ACTIVE' && (
            <Button
              size="small"
              type="link"
              onClick={() => setStatus(record, 'ACTIVE', '已上架，进入今日一句池')}
            >
              上架
            </Button>
          )}
          {record.status === 'ACTIVE' && (
            <Button
              size="small"
              type="link"
              onClick={() => setStatus(record, 'ARCHIVED', '已下架，不再进今日一句池')}
            >
              下架
            </Button>
          )}
        </Space>
      )}
    />
  );
}
