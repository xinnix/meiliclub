import { Tag } from 'antd';

const TEMPLATE_STATUS: Record<string, { color: string; label: string }> = {
  DRAFT: { color: 'default', label: '草稿' },
  ACTIVE: { color: 'success', label: '启用' },
  ARCHIVED: { color: 'warning', label: '停用' },
};

export const CouponTemplateStatusTag = ({ status }: { status: string }) => {
  const cfg = TEMPLATE_STATUS[status] ?? { color: 'default', label: status };
  return <Tag color={cfg.color}>{cfg.label}</Tag>;
};

const COUPON_STATUS: Record<string, { color: string; label: string }> = {
  ISSUED: { color: 'cyan', label: '待使用' },
  REDEEMED: { color: 'green', label: '已兑换' },
  EXPIRED: { color: 'default', label: '已过期' },
};

export const CouponStatusTag = ({ status }: { status: string }) => {
  const cfg = COUPON_STATUS[status] ?? { color: 'default', label: status };
  return <Tag color={cfg.color}>{cfg.label}</Tag>;
};
