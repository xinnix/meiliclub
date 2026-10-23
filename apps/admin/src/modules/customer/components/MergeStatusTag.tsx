import { Tag } from 'antd';

const mergeStatusConfig: Record<string, { color: string; label: string }> = {
  MERGED: { color: 'green', label: '已归并' },
  CONTACT_ONLY: { color: 'blue', label: '仅企微' },
  USER_ONLY: { color: 'purple', label: '仅小程序' },
};

/** OneID 归并状态：三端口客户在聚合列表中的身份补全水位 */
export const MergeStatusTag = ({ status }: { status: string }) => {
  const config = mergeStatusConfig[status] || { color: 'default', label: status };
  return <Tag color={config.color}>{config.label}</Tag>;
};
