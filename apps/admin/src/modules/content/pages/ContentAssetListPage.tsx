import { Image, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { ContentAssetForm } from '../components/ContentAssetForm';

interface ContentAssetRecord {
  id: string;
  type: string;
  assetUrl: string;
  mimeType: string;
  size: number;
  caption?: string | null;
  status: string;
  createdAt: string;
  [key: string]: unknown;
}

const TYPE_LABELS: Record<string, string> = { IMAGE: '图片', VIDEO: '视频', DOC: '文档' };

const columns: ColumnType<ContentAssetRecord>[] = [
  {
    title: '预览',
    dataIndex: 'assetUrl',
    key: 'preview',
    width: 120,
    render: (url: string, record: ContentAssetRecord) => {
      if (!url) return '-';
      if (record.type === 'IMAGE') {
        return <Image src={url} width={72} height={54} style={{ objectFit: 'cover' }} />;
      }
      if (record.type === 'VIDEO') {
        return <video src={url} style={{ width: 96, height: 54, objectFit: 'cover' }} />;
      }
      return (
        <Typography.Link href={url} target="_blank" rel="noreferrer">
          打开
        </Typography.Link>
      );
    },
  },
  {
    title: '说明',
    dataIndex: 'caption',
    key: 'caption',
    render: (val: string) => val || <span style={{ color: '#999' }}>-</span>,
  },
  {
    title: '类型',
    dataIndex: 'type',
    key: 'type',
    width: 90,
    render: (val: string) => <Tag>{TYPE_LABELS[val] ?? val}</Tag>,
  },
  {
    title: '大小',
    dataIndex: 'size',
    key: 'size',
    width: 100,
    render: (val: number) => formatSize(val),
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 80,
    render: (val: string) =>
      val === 'ACTIVE' ? <Tag color="green">启用</Tag> : <Tag color="default">停用</Tag>,
  },
  {
    title: '上传时间',
    dataIndex: 'createdAt',
    key: 'createdAt',
    width: 170,
    render: (val: string) => (val ? new Date(val).toLocaleString('zh-CN') : '-'),
  },
];

function formatSize(bytes: number): string {
  if (!bytes) return '-';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function ContentAssetListPage() {
  return (
    <StandardListPage<ContentAssetRecord>
      resource="contentAsset"
      title="素材库"
      columns={columns}
      formComponent={ContentAssetForm}
      formWidth={640}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索素材说明' }]}
      filterFields={[
        {
          field: 'type',
          type: 'select',
          placeholder: '类型',
          options: [
            { value: 'IMAGE', label: '图片' },
            { value: 'VIDEO', label: '视频' },
            { value: 'DOC', label: '文档' },
          ],
        },
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          options: [
            { value: 'ACTIVE', label: '启用' },
            { value: 'ARCHIVED', label: '停用' },
          ],
        },
      ]}
      permissions={{
        create: 'content:create',
        update: 'content:update',
        delete: 'content:delete',
      }}
    />
  );
}
