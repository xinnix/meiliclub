import { apiPost, DEV_TOKEN } from './http';
import { forceReauth } from '../auth';
import { GEAR_STRATEGY, type Gear } from '../lib/gear';

export interface CopilotReference {
  title: string;
  url: string;
}

/** 心理读数三维（与后端 IntentAnalysis.psychology 同形） */
export type IntentPsychology = { anxiety: number; priceSensitivity: number; trust: number };

export interface CopilotEvent {
  type: 'strategy' | 'error' | 'done' | 'stage' | 'brief' | 'intent';
  strategy?: string;
  delta?: string;
  message?: string;
  generationId?: string;
  references?: CopilotReference[];
  /** 生成前置阶段（首 delta 前）：retrieving=检索知识库，thinking=思考话术 */
  stage?: 'retrieving' | 'thinking';
  /** 合并生成回传的读数（intent 事件） */
  category?: string;
  psychology?: IntentPsychology;
}

export interface IntentResult {
  category: string;
  psychology: IntentPsychology;
  generationId: string;
  cached?: boolean;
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
 * 单档位话术流式生成：POST /api/sidebar/strategy
 * 事件序列：stage{stage} 前置阶段 → strategy{strategy,delta} 增量 → done{generationId,references}
 * gear 决定 persona（稳住/说清/推进/加推）；strategy 仅作归因标签，与 gear 映射一致。
 * generationId 来自 analyzeIntent 响应（后端归因锚点）。
 */ export async function gearStream(
  token: string,
  externalUserId: string,
  gear: Gear,
  generationId: string,
  onEvent: (e: CopilotEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (token === DEV_TOKEN && import.meta.env.DEV) {
    return devGearStream(gear, onEvent);
  }
  const res = await fetch('/api/sidebar/strategy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      externalUserId,
      gear,
      strategy: GEAR_STRATEGY[gear],
      generationId,
    }),
    signal,
  });
  if (res.status === 401) {
    forceReauth();
    throw new Error('登录已过期，正在重新登录…');
  }
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => '');
    throw new Error(`生成失败：HTTP ${res.status}${detail ? ` ${detail.slice(0, 80)}` : ''}`);
  }
  await consumeSse(res, onEvent);
}

/** dev 预览：按档位模拟单策略 SSE 流（验收流式视觉；SSE 不走 http.ts 的 JSON mock） */
async function devGearStream(gear: Gear, onEvent: (e: CopilotEvent) => void): Promise<void> {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const text =
    gear === 'STEADY'
      ? '姐，怀孕期间用护肤品确实得谨慎，这点您问得对。这款精华我们有一份官方成分表，不含孕妇慎用成分，我发您先看，您也可以拿去问产科医生。不着急决定，您先核对。'
      : gear === 'ADVANCE'
        ? '姐，您惦记的那瓶精华会员日今天就结束了，第二件半价。成分是 2% 神经酰胺，温和有依据，我直接给您留两瓶？'
        : gear === 'UPSELL'
          ? '姐，精华配同系列的洁颜蜜效果更好——弱酸配方不打乱屏障。两件一起拿我给您走会员价，比单买省 46 元～'
          : '姐，这款精华核心成分是 2% 神经酰胺复配，28 天泛红面积降 42%（第三方检测报告可查）。成分表我现在发您，您先核对再决定。';
  await wait(300);
  for (const chunk of text.match(/.{1,8}/g) ?? []) {
    onEvent({ type: 'strategy', strategy: GEAR_STRATEGY[gear], delta: chunk });
    await wait(45);
  }
  await wait(200);
  onEvent({
    type: 'done',
    generationId: 'dev-gen-' + Date.now(),
    references: [{ title: '知识库 · 神经酰胺修护机理', url: 'https://example.com/kb/ceramide' }],
  });
}

/**
 * 合并生成流：POST /api/sidebar/assist —— 一个按钮同时拿「读数 + 给销售的判断 + 给客户的话术」
 * 事件序：intent → stage×2 → brief/strategy 两路 delta → done
 * pastedConversation 非空时后端强制重算意图（意图必须基于最新对话）。
 */
export async function assistStream(
  token: string,
  externalUserId: string,
  gear: Gear,
  pastedConversation: string | undefined,
  onEvent: (e: CopilotEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (token === DEV_TOKEN && import.meta.env.DEV) {
    return devAssistStream(gear, onEvent);
  }
  const res = await fetch('/api/sidebar/assist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      externalUserId,
      gear,
      strategy: GEAR_STRATEGY[gear],
      pastedConversation,
    }),
    signal,
  });
  if (res.status === 401) {
    forceReauth();
    throw new Error('登录已过期，正在重新登录…');
  }
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => '');
    throw new Error(`生成失败：HTTP ${res.status}${detail ? ` ${detail.slice(0, 80)}` : ''}`);
  }
  await consumeSse(res, onEvent);
}

/** dev 预览：模拟合并流（读数 → 判断半 → 话术半） */
async function devAssistStream(gear: Gear, onEvent: (e: CopilotEvent) => void): Promise<void> {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  onEvent({
    type: 'intent',
    category: 'SAFETY_CONCERN',
    psychology: { anxiety: 0.55, priceSensitivity: 0.3, trust: 0.6 },
    generationId: 'dev-gen-' + Date.now(),
  });
  await wait(250);
  onEvent({ type: 'stage', stage: 'retrieving' });
  await wait(400);
  onEvent({ type: 'stage', stage: 'thinking' });
  const brief =
    '她连着问了两遍孕妇能不能用，卡点在安全顾虑不在价格。这轮先把可验证依据递到手上，别下医学结论，也别提下单。';
  for (const chunk of brief.match(/.{1,8}/g) ?? []) {
    onEvent({ type: 'brief', delta: chunk });
    await wait(35);
  }
  const talk =
    gear === 'STEADY'
      ? '姐，怀孕期间用护肤品确实得谨慎，这点您问得对。这款我们有一份官方成分表，不含孕妇慎用成分，我发您先看，您也可以拿去问产科医生。不着急决定，您先核对。'
      : gear === 'ADVANCE'
        ? '姐，您惦记的那瓶精华会员日今天就结束了，第二件半价。成分是 2% 神经酰胺，温和有依据，我直接给您留两瓶？'
        : gear === 'UPSELL'
          ? '姐，精华配同系列的洁颜蜜效果更好——弱酸配方不打乱屏障。两件一起拿我给您走会员价，比单买省 46 元～'
          : '姐，这款精华核心成分是 2% 神经酰胺复配，28 天泛红面积降 42%（第三方检测报告可查）。成分表我现在发您，您先核对再决定。';
  await wait(150);
  for (const chunk of talk.match(/.{1,8}/g) ?? []) {
    onEvent({ type: 'strategy', strategy: GEAR_STRATEGY[gear], delta: chunk });
    await wait(45);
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
