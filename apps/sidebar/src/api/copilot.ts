import { apiPost, DEV_TOKEN } from './http';
import { forceReauth } from '../auth';

export interface CopilotReference {
  title: string;
  url: string;
}

export interface CopilotEvent {
  type: 'strategy' | 'error' | 'done' | 'stage';
  strategy?: string;
  delta?: string;
  message?: string;
  generationId?: string;
  references?: CopilotReference[];
  /** 生成前置阶段（首 delta 前）：retrieving=检索知识库，thinking=思考话术 */
  stage?: 'retrieving' | 'thinking';
}

export interface IntentResult {
  category: string;
  psychology: { anxiety: number; priceSensitivity: number; trust: number };
  generationId: string;
  cached?: boolean;
}

export const STRATEGY_LABELS: Record<string, string> = {
  A_RATIONAL: 'A · 理性科普',
  B_EMOTIONAL: 'B · 感性逼单',
  C_UPSELL: 'C · 搭售升级',
};

/** 风格便签短标签（chips 用，结果卡标题用全称） */
export const STRATEGY_SHORT: Record<string, string> = {
  A_RATIONAL: '理性科普',
  B_EMOTIONAL: '感性逼单',
  C_UPSELL: '搭售升级',
};

export const STRATEGY_ORDER = ['A_RATIONAL', 'B_EMOTIONAL', 'C_UPSELL'] as const;

/**
 * 理性↔感性滑杆（0-100）：<50 归 A_RATIONAL、≥50 归 B_EMOTIONAL（与后端 toneDirective 同档）。
 * toneLabel 档位文案与后端 prompt 注入档位一一对应。
 */
export function strategyForTone(tone: number): 'A_RATIONAL' | 'B_EMOTIONAL' {
  return tone < 50 ? 'A_RATIONAL' : 'B_EMOTIONAL';
}

export function toneLabel(tone: number): string {
  if (tone < 20) return '纯理性科普';
  if (tone < 45) return '偏理性';
  if (tone <= 55) return '理性感性均衡';
  if (tone < 80) return '偏感性';
  return '强感性';
}

export const INTENT_LABELS: Record<string, string> = {
  USAGE_CONSULTATION: '使用咨询',
  OBJECTION_PRICE: '价格异议',
  SAFETY_CONCERN: '安全顾虑',
  COMPLAINT: '投诉',
  GENERAL: '一般',
};

/**
 * 意图分析（非流式）：意图类别 + 心理三维。
 * 带 pastedConversation 时后端强制重跑并覆写节流缓存（前端同步传 force 双保险）。
 */
export function analyzeIntent(
  token: string,
  externalUserId: string,
  opts?: { pastedConversation?: string; force?: boolean },
): Promise<IntentResult> {
  return apiPost<IntentResult>('/sidebar/intent', token, {
    externalUserId,
    pastedConversation: opts?.pastedConversation?.trim() || undefined,
    force: opts?.force || undefined,
  });
}

/** SSE 消费共享 helper：逐 data: 行 JSON 解析回调 */
async function consumeSse(res: Response, onEvent: (e: CopilotEvent) => void): Promise<void> {
  const reader = res.body!.getReader();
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

/**
 * 单策略话术流式生成：POST /api/sidebar/strategy
 * 事件序列：stage{stage} 前置阶段 → strategy{strategy,delta} 增量 → done{generationId,references}
 * generationId 来自 analyzeIntent 响应（后端归因锚点）
 * tone：理性↔感性滑杆 0-100（可选，仅 A/B 策略注入风格倾向）
 */
export async function strategyStream(
  token: string,
  externalUserId: string,
  strategy: string,
  generationId: string,
  onEvent: (e: CopilotEvent) => void,
  signal?: AbortSignal,
  tone?: number,
): Promise<void> {
  if (token === DEV_TOKEN && import.meta.env.DEV) {
    return devStrategyStream(strategy, onEvent, tone);
  }
  const res = await fetch('/api/sidebar/strategy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ externalUserId, strategy, generationId, tone }),
    signal,
  });
  if (res.status === 401) {
    forceReauth();
    throw new Error('登录已过期，正在重新登录…');
  }
  if (!res.ok || !res.body) {
    throw new Error(`生成失败：HTTP ${res.status}`);
  }
  await consumeSse(res, onEvent);
}

/** dev 预览：按传入风格+滑杆档位模拟单策略 SSE 流（验收流式视觉；SSE 不走 http.ts 的 JSON mock） */
async function devStrategyStream(
  strategy: string,
  onEvent: (e: CopilotEvent) => void,
  tone?: number,
): Promise<void> {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const t = tone ?? 40;
  // 与后端 toneDirective 同档：五档 mock 文案直观演示滑杆差异
  const byTone: [min: number, text: string][] = [
    [
      0,
      '姐，这款精华核心成分是 2% 神经酰胺复配，28 天泛红面积降 42%（第三方检测报告可查）。成分表我现在发您，您先核对再决定。',
    ],
    [
      20,
      '姐，这款精华的核心成分是 2% 神经酰胺复配，专门修护敏感肌屏障，实验数据 28 天泛红降 42%。成分表我发您，可以先看再决定，换季用正合适～',
    ],
    [
      45,
      '姐，理解您换季脸上的小心思～这款精华 2% 神经酰胺修护屏障，28 天泛红降 42%。先共情再给个实在理由：会员价这两天有，试试不亏。',
    ],
    [
      56,
      '姐，您上次说换季脸就容易闹脾气，这次会员日第二件半价就两天，囤两瓶正好用到一个换季周期。成分是 2% 神经酰胺，温和有依据的～',
    ],
    [
      80,
      '姐！您惦记的那瓶精华会员日今天最后一天啦，第二件半价错过等俩月！神经酰胺修护屏障，换季刚需，我直接给您留两瓶？',
    ],
  ];
  const text =
    (strategy === 'C_UPSELL'
      ? '姐，精华配同系列的洁颜蜜效果更好——弱酸配方不打乱屏障。两件一起拿我给您走会员价，比单买省 46 元～'
      : [...byTone].reverse().find(([min]) => t >= min)?.[1]) ?? byTone[1][1];
  await wait(300);
  for (const chunk of text.match(/.{1,8}/g) ?? []) {
    onEvent({ type: 'strategy', strategy, delta: chunk });
    await wait(50);
  }
  await wait(200);
  onEvent({
    type: 'done',
    generationId: 'dev-gen-' + Date.now(),
    references: [{ title: '知识库 · 神经酰胺修护机理', url: 'https://example.com/kb/ceramide' }],
  });
}

/** 上报来源（看板主维度，对齐后端 SendEventSource） */
export type SendEventSource = 'COPILOT' | 'TASK' | 'PRODUCT_CARD' | 'COUPON_CARD';

export interface SendRecordInput {
  externalUserId: string;
  generationId?: string;
  strategy?: string;
  source?: SendEventSource;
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
