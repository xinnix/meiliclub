import { Tag } from 'antd';

const STATUS_MAP: Record<string, { color: string; text: string }> = {
  PENDING: { color: 'orange', text: '未核销' },
  REDEEMED: { color: 'green', text: '已核销' },
};

export function ExternalOrderStatusTag({ status }: { status: string }) {
  const conf = STATUS_MAP[status] ?? { color: 'default', text: status };
  return <Tag color={conf.color}>{conf.text}</Tag>;
}
