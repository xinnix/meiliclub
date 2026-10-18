/** 语气风格学习模块的固定枚举展示配置（Select options 用常量数组，防 rc-select 受控时序坑） */

export const STYLE_BATCH_STATUS_META: Record<string, { label: string; color: string }> = {
  DRAFT: { label: '待分析', color: 'default' },
  ANALYZING: { label: '提炼中', color: 'processing' },
  PENDING_REVIEW: { label: '待复核', color: 'warning' },
  APPLIED: { label: '已生效', color: 'success' },
  RETIRED: { label: '已回滚', color: 'default' },
  FAILED: { label: '失败', color: 'error' },
};

export const STYLE_SOURCE_TYPE_LABEL: Record<string, string> = {
  PASTE: '粘贴',
  FILE: '文件',
};

export const STYLE_SCENE_TAG_OPTIONS = [
  { value: 'GREETING', label: '欢迎' },
  { value: 'CONSULT', label: '咨询' },
  { value: 'SALES', label: '购买' },
  { value: 'AFTERSALE', label: '售后' },
  { value: 'OFF_TOPIC', label: '闲聊' },
  { value: 'OTHER', label: '其他' },
];

export const STYLE_SCENE_TAG_LABEL: Record<string, string> = Object.fromEntries(
  STYLE_SCENE_TAG_OPTIONS.map((o) => [o.value, o.label]),
);

export const STYLE_FORMALITY_OPTIONS = [
  { value: 'CASUAL', label: '随意口语' },
  { value: 'FRIENDLY', label: '亲切友好' },
  { value: 'PROFESSIONAL', label: '专业正式' },
  { value: 'FORMAL', label: '正式商务' },
];

export interface StyleExampleItem {
  id?: string;
  sceneTag: string;
  customerMsg: string;
  servicerReply: string;
}

export interface StyleBatchRecord {
  id: string;
  sourceType: string;
  fileName?: string | null;
  status: string;
  stats?: { pairCount?: number; turnCount?: number; skippedLines?: number } | null;
  styleProfileDraft?: {
    overview: string;
    traits: string[];
    vocabulary: string[];
    taboos: string[];
    formality: string;
  } | null;
  styleProfileApplied?: StyleBatchRecord['styleProfileDraft'];
  analysisError?: string | null;
  appliedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  rawContent?: string;
  parsedPairs?: { customerMsg: string; servicerReply: string }[];
  examples?: StyleExampleItem[];
  createdBy?: { id: string; username: string } | null;
  appliedBy?: { id: string; username: string } | null;
  [key: string]: unknown;
}
