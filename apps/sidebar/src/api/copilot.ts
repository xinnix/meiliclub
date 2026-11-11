import { apiGet, apiPost, DEV_TOKEN } from './http';
import { forceReauth } from '../auth';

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
  /** 洞察推送建议（intent 事件）：此刻是否适合推商品卡/优惠券 */
  pushHint?: PushHint | null;
}

/** 洞察推送建议：AI 判断此刻是否适合推商品卡/优惠券（null=不建议） */
export interface PushHint {
  type: 'PRODUCT' | 'COUPON' | null;
  reason?: string;
}

export interface IntentResult {
  category: string;
  psychology: IntentPsychology;
  generationId: string;
  cached?: boolean;
  pushHint?: PushHint | null;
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
 * 换一版：同 generationId 重写当前回复（不重算意图）。POST /api/sidebar/strategy
 * 事件序列：stage{stage} 前置阶段 → strategy{strategy,delta} 增量 → done{generationId,references}
 */
export async function regenStream(
  token: string,
  externalUserId: string,
  generationId: string,
  onEvent: (e: CopilotEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (token === DEV_TOKEN && import.meta.env.DEV) {
    return devRegenStream(onEvent);
  }
  const res = await fetch('/api/sidebar/strategy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      externalUserId,
      strategy: 'AUTO',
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

/** dev 预览：模拟换一版（同 generationId 重写话术）SSE 流 */
async function devRegenStream(onEvent: (e: CopilotEvent) => void): Promise<void> {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await wait(300);
  onEvent({ type: 'stage', stage: 'thinking' });
  const talk =
    '姐，润透保湿套组里这支芙润安瓶精华，主打保湿修护打底，是与台北医学大学临床合作的配方体系（以备案为准）。哺乳期以温和保湿为主正合适，成分表我这就发您，您核对完、问过医生再决定，不着急。';
  await wait(400);
  for (const chunk of talk.match(/.{1,8}/g) ?? []) {
    onEvent({ type: 'strategy', strategy: 'AUTO', delta: chunk });
    await wait(45);
  }
  await wait(200);
  onEvent({
    type: 'done',
    generationId: 'dev-gen-' + Date.now(),
    references: [{ title: '知识库 · 哺乳期温和方案', url: 'https://example.com/kb/breastfeeding' }],
  });
}

/**
 * 合并生成流：POST /api/sidebar/assist —— 一个按钮同时拿「读数 + 给销售的判断 + 给客户的话术」
 * 事件序：intent → stage×2 → brief/strategy 两路 delta → done
 * pastedConversation 非空时后端强制重算意图（意图必须基于最新对话）。
 * strategy 固定 'AUTO'：打法由 LLM 按对话自定，字段仅作发送归因。
 */
export async function assistStream(
  token: string,
  externalUserId: string,
  pastedConversation: string | undefined,
  onEvent: (e: CopilotEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (token === DEV_TOKEN && import.meta.env.DEV) {
    return devAssistStream(onEvent);
  }
  const res = await fetch('/api/sidebar/assist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      externalUserId,
      strategy: 'AUTO',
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

/** dev 预览：模拟合并流（读数 → 判断半 → 话术半），AUTO 打法 */
async function devAssistStream(onEvent: (e: CopilotEvent) => void): Promise<void> {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  onEvent({
    type: 'intent',
    category: 'SAFETY_CONCERN',
    psychology: { anxiety: 0.55, priceSensitivity: 0.3, trust: 0.6 },
    generationId: 'dev-gen-' + Date.now(),
    pushHint: null,
  });
  await wait(250);
  onEvent({ type: 'stage', stage: 'retrieving' });
  await wait(400);
  onEvent({ type: 'stage', stage: 'thinking' });
  const brief =
    '她连问两遍哺乳期能不能用，是在急安全问题没人给她准话。这轮先把可验证的成分表递到手上，别下医学结论，也别提下单。';
  for (const chunk of brief.match(/.{1,8}/g) ?? []) {
    onEvent({ type: 'brief', delta: chunk });
    await wait(35);
  }
  const talk =
    '姐，哺乳期用护肤品确实得谨慎，这点您问得对。芙修因芙蓉霜定位日常保湿护理，配方温和；我把官方成分表发您，您拿去问产科医生核对。不着急决定，您先核对。';
  await wait(150);
  for (const chunk of talk.match(/.{1,8}/g) ?? []) {
    onEvent({ type: 'strategy', strategy: 'AUTO', delta: chunk });
    await wait(45);
  }
  await wait(200);
  onEvent({
    type: 'done',
    generationId: 'dev-gen-' + Date.now(),
    references: [
      { title: '知识库 · 特殊人群与特殊阶段（孕哺）', url: 'https://example.com/kb/pregnancy' },
    ],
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

/** 成员工作统计（顶栏状态条静息态展示） */
export interface WorkStats {
  /** AI 起草流水累计条数 */
  generated: number;
  /** 递出产出物累计次数（话术 + 商品/券卡片） */
  assisted: number;
}

/** 拉取成员工作统计：起草/协助全量累计，一轮工作结束时重拉即可刷新 */
export function fetchWorkStats(token: string): Promise<WorkStats> {
  return apiGet<WorkStats>('/sidebar/stats', token);
}
