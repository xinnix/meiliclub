import { apiPost, DEV_TOKEN } from './http';
import { forceReauth } from '../auth';

export interface CopilotReference {
  title: string;
  url: string;
}

export interface CopilotEvent {
  type: 'intent' | 'strategy' | 'error' | 'done';
  category?: string;
  psychology?: { anxiety: number; priceSensitivity: number; trust: number };
  strategy?: string;
  delta?: string;
  message?: string;
  generationId?: string;
  references?: CopilotReference[];
}

export const STRATEGY_LABELS: Record<string, string> = {
  A_RATIONAL: 'A · 理性科普',
  B_EMOTIONAL: 'B · 感性逼单',
  C_UPSELL: 'C · 搭售升级',
};

export const STRATEGY_ORDER = ['A_RATIONAL', 'B_EMOTIONAL', 'C_UPSELL'] as const;

export const INTENT_LABELS: Record<string, string> = {
  USAGE_CONSULTATION: '使用咨询',
  OBJECTION_PRICE: '价格异议',
  SAFETY_CONCERN: '安全顾虑',
  COMPLAINT: '投诉',
  GENERAL: '一般',
};

/**
 * SSE 消费：POST /api/sidebar/analyze，逐事件回调
 * 事件序列：intent → strategy(A/B/C delta) → done
 * pastedConversation：销售粘贴的实时对话（可选，作为最高优先级上下文）
 */
export async function analyzeStream(
  token: string,
  externalUserId: string,
  onEvent: (e: CopilotEvent) => void,
  signal?: AbortSignal,
  pastedConversation?: string,
): Promise<void> {
  if (token === DEV_TOKEN && import.meta.env.DEV) return devAnalyze(onEvent);
  const res = await fetch('/api/sidebar/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      externalUserId,
      pastedConversation: pastedConversation?.trim() || undefined,
    }),
    signal,
  });
  if (res.status === 401) {
    forceReauth();
    throw new Error('登录已过期，正在重新登录…');
  }
  if (!res.ok || !res.body) {
    throw new Error(`分析失败：HTTP ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload) continue;
      try {
        onEvent(JSON.parse(payload));
      } catch {
        /* 跳过非法分片 */
      }
    }
  }
}

/** dev 预览：模拟 SSE 事件序列（intent → 3 策略增量 → done），验收流式视觉 */
async function devAnalyze(onEvent: (e: CopilotEvent) => void): Promise<void> {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await wait(400);
  onEvent({
    type: 'intent',
    category: 'OBJECTION_PRICE',
    psychology: { anxiety: 6.5, priceSensitivity: 8.2, trust: 4.1 },
  });
  const texts: Record<string, string> = {
    A_RATIONAL:
      '姐，这款精华的核心成分是 2% 神经酰胺复配，专门修护敏感肌屏障。实验室数据 28 天泛红面积降 42%，成分表我发您，可以先看再决定～',
    B_EMOTIONAL:
      '姐，您上次说换季脸就容易闹脾气，这次会员日第二件半价就两天，囤两瓶正好用到一个换季周期，错过又要等俩月啦～',
    C_UPSELL:
      '姐，精华配同系列的洁颜蜜效果更好——弱酸配方不打乱屏障。两件一起拿我给您走会员价，比单买省 46 元～',
  };
  for (const s of STRATEGY_ORDER) {
    for (const chunk of texts[s].match(/.{1,8}/g) ?? []) {
      onEvent({ type: 'strategy', strategy: s, delta: chunk });
      await wait(50);
    }
  }
  await wait(200);
  onEvent({
    type: 'done',
    generationId: 'dev-gen-' + Date.now(),
    references: [{ title: '知识库 · 神经酰胺修护机理', url: 'https://example.com/kb/ceramide' }],
  });
}

export interface SendRecordInput {
  externalUserId: string;
  generationId?: string;
  strategy?: string;
  msgType: 'text' | 'miniprogram';
  adopted?: boolean;
  contentSnapshot?: string;
}

/** 发送事件上报（采纳率 + 合规审计） */
export function reportSend(token: string, payload: SendRecordInput) {
  return apiPost<{ id: string; sentAt: string }>('/sidebar/send/record', token, payload);
}

/** 更新客户画像（原「生成标签」升级）：粘贴对话 → 强制重生成画像段落 + 标签副产品 */
export function updateProfile(token: string, externalUserId: string, pastedConversation?: string) {
  return apiPost<{
    summary: string | null;
    profileUpdatedAt: string | null;
    skippedReason: string | null;
  }>('/sidebar/profile/update', token, {
    externalUserId,
    pastedConversation: pastedConversation?.trim() || undefined,
  });
}
