import { Tag } from 'antd';

const statusConfig: Record<string, { color: string; text: string }> = {
  DRAFT: { color: 'default', text: '草稿' },
  ACTIVE: { color: 'success', text: '上架' },
  OFFLINE: { color: 'warning', text: '已下架' },
};

export function GiftStatusTag({ status }: { status: string }) {
  const config = statusConfig[status] || { color: 'default', text: status };
  return <Tag color={config.color}>{config.text}</Tag>;
}
