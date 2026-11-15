import { Tag } from 'antd';

const TYPE_CONFIG: Record<string, { color: string; label: string }> = {
  ENTITY: { color: 'blue', label: '实体' },
  POLICY: { color: 'orange', label: '政策' },
  RECO: { color: 'purple', label: '推荐' },
};

export const KnowledgeTypeTag = ({ nodeType }: { nodeType: string }) => {
  const cfg = TYPE_CONFIG[nodeType] ?? { color: 'default', label: nodeType };
  return <Tag color={cfg.color}>{cfg.label}</Tag>;
};

const STATUS_CONFIG: Record<string, { color: string; label: string }> = {
  DRAFT: { color: 'default', label: '草稿' },
  ACTIVE: { color: 'success', label: '启用' },
  ARCHIVED: { color: 'warning', label: '停用' },
};

export const KnowledgeStatusTag = ({ status }: { status: string }) => {
  const cfg = STATUS_CONFIG[status] ?? { color: 'default', label: status };
  return <Tag color={cfg.color}>{cfg.label}</Tag>;
};

// F5.1 知识文档状态徽标
const DOC_STATUS_CONFIG: Record<string, { color: string; label: string }> = {
  UPLOADED: { color: 'default', label: '待处理' },
  PARSING: { color: 'processing', label: '解析中' },
  EXTRACTING: { color: 'processing', label: '提炼中' },
  PARTIAL: { color: 'warning', label: '部分失败' },
  DONE: { color: 'success', label: '完成' },
  FAILED: { color: 'error', label: '失败' },
};

export const KnowledgeDocStatusTag = ({ status }: { status: string }) => {
  const cfg = DOC_STATUS_CONFIG[status] ?? { color: 'default', label: status };
  return <Tag color={cfg.color}>{cfg.label}</Tag>;
};
