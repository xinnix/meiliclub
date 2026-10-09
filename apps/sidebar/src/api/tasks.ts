import { apiGet, apiPost } from './http';

export interface CopilotTaskBrief {
  id: string;
  taskType: string;
  taskLabel?: string;
  title?: string | null;
  triggerAt: string;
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

/** 待跟进任务列表（到期 PENDING，派单任务仅归属销售可见，附已缓存话术） */
export function fetchTasks(token: string, externalUserId: string) {
  return apiGet<CopilotTaskBrief[]>(
    `/sidebar/tasks?externalUserId=${encodeURIComponent(externalUserId)}`,
    token,
  );
}

/** 生成复购跟进话术（force=true 换一条） */
export function generateFollowup(
  token: string,
  taskId: string,
  externalUserId: string,
  force = false,
) {
  return apiPost<{ suggestText: string }>(`/sidebar/tasks/${taskId}/followup`, token, {
    externalUserId,
    force,
  });
}

/** 任务完成（sent）/忽略（dismissed） */
export function completeTask(
  token: string,
  taskId: string,
  externalUserId: string,
  action: 'sent' | 'dismissed',
) {
  return apiPost<{ status: string }>(`/sidebar/tasks/${taskId}/complete`, token, {
    externalUserId,
    action,
  });
}
