import { apiGet, apiPost } from './http';

export interface CopilotTaskBrief {
  id: string;
  taskType: string;
  taskLabel?: string;
  title?: string | null;
  triggerAt: string;
  // 客户身份（跨客户待办：显示客户名 + 跳转会话 openEnterpriseChat）
  contactNickname?: string | null;
  contactExternalUserId?: string | null;
  orderNo?: string;
  productName?: string | null;
  totalAmountFen?: number;
  fulfilledAt?: string;
  note?: string | null;
  suggestText?: string | null;
  // ESCALATION（AI 转人工交接）专有
  escalationReason?: string | null;
  targetReason?: string | null;
  summary?: {
    customerDemand: string;
    aiAnswered: string;
    emotion: string;
    keyMemory: string[];
    suggestedAction: string;
  } | null;
}

/**
 * 待跟进任务列表（到期 PENDING，派单任务仅归属销售可见，附已缓存话术）。
 * externalUserId 传 = 限定该客户（交接深链页）；不传 = 当前销售跨客户全局待办。
 */
export function fetchTasks(token: string, externalUserId?: string) {
  const q = externalUserId ? `?externalUserId=${encodeURIComponent(externalUserId)}` : '';
  return apiGet<CopilotTaskBrief[]>(`/sidebar/tasks${q}`, token);
}

/** 生成跟进话术（归属任务客户生成，跨客户任务不取当前会话画像；force=true 换一条） */
export function generateFollowup(token: string, taskId: string, force = false) {
  return apiPost<{ suggestText: string }>(`/sidebar/tasks/${taskId}/followup`, token, { force });
}

/** 任务完成（sent）/忽略（dismissed） */
export function completeTask(token: string, taskId: string, action: 'sent' | 'dismissed') {
  return apiPost<{ status: string }>(`/sidebar/tasks/${taskId}/complete`, token, { action });
}
