import { apiGet, apiPost } from './http';

export interface TagItem {
  name: string;
  source: 'CHANNEL' | 'LIVECODE' | 'BEHAVIOR' | 'MANUAL';
  refId?: string;
  at: string;
}

export interface OrderBrief {
  id: string;
  orderNo: string;
  status: string;
  totalAmountFen: number;
  productName: string | null;
  category?: string | null;
  source: string;
  createdAt: string;
  paidAt: string | null;
}

export interface MemoryBrief {
  id: string;
  type: 'PREFERENCE' | 'TABOO' | 'CYCLE' | 'HISTORY' | 'CONTEXT' | 'AUTHORIZATION';
  subject: string;
  content: string;
  confidence: number;
  status: 'ACTIVE' | 'NEEDS_REVIEW' | 'SUPERSEDED' | 'RETIRED';
  locked: boolean;
  updatedAt: string;
  // ── 画像分层优化新增（后端 payload 已带；可选兼容旧缓存/渐进更新的 mock）──
  /** 重要性 1-5（LLM 自评，与 confidence 证据可信度正交）；排序与强调用 */
  weight?: number;
  /** LLM 摘录的素材原句（弹窗溯源；人工行常为 null） */
  excerpt?: string | null;
  /** 首次记录时间 */
  createdAt?: string;
  /** profile_run | manual | admin | sidebar */
  sourceType?: string;
  /** 人工备注 / SUPERSEDED 原因 */
  note?: string | null;
}

/** 画像要点条目（Contact.profilePoints，customer_profile 场景产物） */
export interface ProfilePoint {
  text: string;
  weight: number;
  /** 该条形成时间（文本未变条目继承旧时间） */
  at: string;
}

export interface ProfileResponse {
  member: { userId: string; corpId: string };
  external: { userName?: string | null; avatarUrl?: string | null; isFollow?: boolean } | null;
  contact: {
    id: string;
    nickname: string | null;
    avatarUrl: string | null;
    intentLevel: string;
    status: string;
    /** 画像概览（对全部要点的连续总结）：null = 尚未生成 */
    profileSummary: string | null;
    /** 画像要点条目（展开层主数据，每条带形成时间+权重） */
    profilePoints: ProfilePoint[];
    profileUpdatedAt: string | null;
    profileLocked: boolean;
  };
  tags: TagItem[];
  /** 结构化记忆（ContactMemory，vision §8）：记忆卡数据源 */
  memories: MemoryBrief[];
  orders: OrderBrief[];
  stats: {
    totalOrders: number;
    paidOrders: number;
    totalPaidAmountFen: number;
    pointsBalance: number;
    firstOrderAt: string | null;
    lastOrderAt: string | null;
  };
  recentMessages: { role: string; type?: string; content: string; createdAt: string }[];
}

export interface JsapiConfig {
  appId: string;
  agentid: number;
  timestamp: number;
  nonceStr: string;
  signature: string; // wx.config 用（企业 jsapi_ticket 签名）
  agentSignature: string; // wx.agentConfig 用（agent_config ticket 签名）
}

export function fetchProfile(token: string, externalUserId: string): Promise<ProfileResponse> {
  return apiGet<ProfileResponse>(
    `/sidebar/profile?externalUserId=${encodeURIComponent(externalUserId)}`,
    token,
  );
}

export function fetchJsapiConfig(token: string, url: string): Promise<JsapiConfig> {
  return apiPost<JsapiConfig>('/sidebar/jsapi-config', token, { url });
}

// ─── 客户记忆（ContactMemory）：销售侧查改删（自动上锁，AI 不覆盖） ─────────

export function saveMemory(
  token: string,
  input: {
    externalUserId: string;
    memoryId?: string;
    type: MemoryBrief['type'];
    subject: string;
    content: string;
  },
): Promise<MemoryBrief> {
  return apiPost<MemoryBrief>('/sidebar/memories/save', token, input);
}

export function confirmMemory(
  token: string,
  memoryId: string,
  externalUserId: string,
): Promise<MemoryBrief> {
  return apiPost<MemoryBrief>(`/sidebar/memories/${memoryId}/confirm`, token, { externalUserId });
}

export function deleteMemory(
  token: string,
  memoryId: string,
  externalUserId: string,
): Promise<MemoryBrief> {
  return apiPost<MemoryBrief>(`/sidebar/memories/${memoryId}/delete`, token, { externalUserId });
}
