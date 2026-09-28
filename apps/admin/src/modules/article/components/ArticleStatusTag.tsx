import { Tag } from 'antd';

const colorMap: Record<string, string> = {
  DRAFT: 'default',
  PUBLISHED: 'green',
  OFFLINE: 'orange',
};

const labelMap: Record<string, string> = {
  DRAFT: '草稿',
  PUBLISHED: '已发布',
  OFFLINE: '已下线',
};

export function ArticleStatusTag({ status }: { status: string }) {
  return <Tag color={colorMap[status] || 'default'}>{labelMap[status] || status}</Tag>;
}
