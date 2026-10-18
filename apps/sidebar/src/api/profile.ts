import { apiGet, apiPost } from './http';

export interface TagItem {
  name: string;
  source: 'CHANNEL' | 'LIVECODE' | 'BEHAVIOR';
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
    /** 画像段落（customer_profile 场景产物）：null = 尚未生成 */
    profileSummary: string | null;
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
  recentMessages: { role: string; content: string; createdAt: string }[];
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
