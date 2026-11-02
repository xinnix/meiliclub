import type { MemoryBrief, OrderBrief, ProfileResponse } from '../api/profile';
import type { CopilotTaskBrief } from '../api/tasks';
import type { Gear } from './gear';

/**
 * 副驾的「脑」：把画像/记忆/订单/会话/待办压成同一形状的事实（Evidence），
 * 再由规则引擎产出唯一的结论（Insight）。
 *
 * 设计约束（一体化）：
 * - 事实只有一种形状，所以它能在「现在」当依据 chip，也能在「记下了」当时间线一行，
 *   还可以被规则引用——同一条数据只存在一处，被引用时才浮上来。
 * - 结论只有一条，且必须能被 refs 解释（每条结论都说得出凭什么）。
 * - 灯（lamp）与结论（headline/gear）解耦：灯是风险层，结论是动作层，
 *   避免「孕期」既当灯又当结论的重复。
 */

export type Lamp = 'RED' | 'AMBER' | null;

export type EvidenceKind = 'TABOO' | 'MEMORY' | 'ORDER' | 'SESSION' | 'TAG' | 'TASK' | 'PROFILE';

export interface Evidence {
  id: string;
  kind: EvidenceKind;
  /** 一句话事实（时间线直接可读，不用再看原文） */
  fact: string;
  /** 极短标签（依据 chip 用，2-8 字） */
  short?: string;
  /** 时间/来源（11px meta） */
  meta?: string;
  /** 排序用时间戳；0 = 无时间（画像段落等） */
  at: number;
}

/** 类型标签（时间线行首） */
export const EVIDENCE_LABEL: Record<EvidenceKind, string> = {
  TABOO: '禁忌',
  MEMORY: '记忆',
  ORDER: '订单',
  SESSION: '会话',
  TAG: '标签',
  TASK: '待办',
  PROFILE: '画像',
};

export interface Insight {
  /** 结论一句话（全页最重的一行） */
  headline: string;
  /** 结论展开：为什么 + 怎么做 */
  detail: string;
  /** 推荐档位（AI 选中，销售可改） */
  gear: Gear;
  /** 告警灯（风险层，与结论解耦） */
  lamp: Lamp;
  lampText: string | null;
  /** 这条结论引用的事实（现在段的依据 chips） */
  refs: string[];
}

const DAY = 86_400_000;

function fmtDay(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function daysSince(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / DAY));
}

function yuan(fen: number): string {
  return `¥${Math.round(fen / 100).toLocaleString()}`;
}

function clip(s: string, n: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

/** chip 短标签：先切到第一个标点（读到成句的片段），仍超长再截 */
function shortOf(s: string, n = 12): string {
  const t = s.replace(/\s+/g, ' ').trim();
  const cut = t.split(/[，。！？；,.!?;]/)[0] || t;
  return cut.slice(0, n);
}

/** 心理读数展示（0-1，一位小数） */
export function fmtScore(v?: number | null): string {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(1) : '—';
}

const PREGNANCY_RE = /孕|哺乳|备孕|产后|宝宝|婴儿|孕妇/;

function isPregnancyMemory(m: MemoryBrief): boolean {
  return m.type === 'CONTEXT' && PREGNANCY_RE.test(`${m.subject}${m.content}`);
}

function orderFact(o: OrderBrief): string {
  return `${o.productName ?? '订单'} ${yuan(o.totalAmountFen)}`;
}

function taskFact(t: CopilotTaskBrief): string {
  if (t.taskType === 'REPURCHASE') {
    const d = daysSince(t.fulfilledAt);
    return `复购到期：${t.productName ?? '上次购买'}${d !== null ? `（已 ${d} 天）` : ''}`;
  }
  if (t.taskType === 'ESCALATION') return `转人工：${t.title ?? t.escalationReason ?? '待接管'}`;
  return t.title ?? t.taskLabel ?? '待跟进';
}

/**
 * 全域事实：画像/标签/记忆/订单/会话/待办 → 单一 Evidence 列表（按时间倒序）。
 * 纯前端聚合，数据全部来自已有接口，无新增请求。
 */
export function buildEvidence(profile: ProfileResponse, tasks: CopilotTaskBrief[]): Evidence[] {
  const out: Evidence[] = [];
  const contact = profile.contact;

  if (contact.profileSummary) {
    out.push({
      id: 'profile',
      kind: 'PROFILE',
      fact: contact.profileSummary,
      short: '客户画像',
      meta: contact.profileUpdatedAt ? `${fmtDay(contact.profileUpdatedAt)} 更新` : '画像',
      at: contact.profileUpdatedAt ? Date.parse(contact.profileUpdatedAt) || 0 : 0,
    });
  }

  for (const tag of profile.tags) {
    out.push({
      id: `tag-${tag.name}`,
      kind: 'TAG',
      fact: tag.name,
      short: tag.name,
      meta: '标签',
      at: Date.parse(tag.at) || 0,
    });
  }

  for (const m of profile.memories) {
    out.push({
      id: `mem-${m.id}`,
      kind: m.type === 'TABOO' ? 'TABOO' : 'MEMORY',
      fact: m.type === 'TABOO' ? `${m.subject}：${m.content}` : m.content,
      short: m.subject,
      meta: `${fmtDay(m.updatedAt)} 记下`,
      at: Date.parse(m.updatedAt) || 0,
    });
  }

  for (const o of profile.orders) {
    const at = o.paidAt ?? o.createdAt;
    out.push({
      id: `ord-${o.id}`,
      kind: 'ORDER',
      fact: orderFact(o),
      short: o.productName ?? '订单',
      meta: `${fmtDay(at)} ${o.paidAt ? '付款' : '下单'}`,
      at: Date.parse(at) || 0,
    });
  }

  profile.recentMessages.forEach((m, i) => {
    // 只收客户自己说的话 + 销售粘贴的私聊片段（客服话术/系统注记对结论没贡献）
    if (m.role !== 'user' && m.role !== 'customer' && m.role !== 'note') return;
    const isPaste = m.role === 'note';
    out.push({
      id: `msg-${i}`,
      kind: 'SESSION',
      fact: `${isPaste ? '销售粘贴' : '她说'}：${clip(m.content, 46)}`,
      short: shortOf(m.content),
      meta: fmtDay(m.createdAt),
      at: Date.parse(m.createdAt) || 0,
    });
  });

  for (const t of tasks) {
    out.push({
      id: `task-${t.id}`,
      kind: 'TASK',
      fact: taskFact(t),
      short: t.taskType === 'REPURCHASE' ? '复购到期' : '待跟进',
      meta: fmtDay(t.triggerAt),
      at: Date.parse(t.triggerAt) || 0,
    });
  }

  return out.sort((a, b) => b.at - a.at);
}

export interface DecideInput {
  profile: ProfileResponse;
  /** 意图分类（/sidebar/intent）：用来识别投诉/安全顾虑 */
  category?: string | null;
  /** 心理读数（0-1）；未加载完为 null，规则自动降级到意向等级 */
  psych?: { anxiety: number; priceSensitivity: number; trust: number } | null;
  /** 当前这位客户身上最高优先的待办（跨客户任务不参与结论） */
  currentTask?: CopilotTaskBrief | null;
  evidence: Evidence[];
}

/** 风险层：禁忌/转人工/投诉 = 红，安全顾虑/复购到期 = 橙，其余静默 */
function computeLamp(
  profile: ProfileResponse,
  category: string | null | undefined,
  taboos: MemoryBrief[],
  currentTask: CopilotTaskBrief | null | undefined,
  repurchase: CopilotTaskBrief | null,
): { lamp: Lamp; lampText: string | null } {
  if (currentTask?.taskType === 'ESCALATION') return { lamp: 'RED', lampText: '转人工待接管' };
  if (taboos.length) return { lamp: 'RED', lampText: `禁忌 · ${taboos[0].subject}` };
  if (category === 'COMPLAINT') return { lamp: 'RED', lampText: '投诉待处理' };
  if (category === 'SAFETY_CONCERN') return { lamp: 'AMBER', lampText: '安全顾虑' };
  const pregnant = profile.memories.find(isPregnancyMemory);
  if (pregnant) return { lamp: 'AMBER', lampText: `场景 · ${pregnant.subject}` };
  if (repurchase) {
    const d = daysSince(repurchase.fulfilledAt);
    return { lamp: 'AMBER', lampText: `复购到期${d !== null ? ` ${d} 天` : ''}` };
  }
  return { lamp: null, lampText: null };
}

/**
 * 结论引擎。优先级：风险 > 情绪 > 未解决的异议 > 时机 > 兜底。
 * 命中即停，一条规则同时给出结论、档位与引用的事实。
 */
export function decide({ profile, category, psych, currentTask, evidence }: DecideInput): Insight {
  const taboos = profile.memories.filter((m) => m.type === 'TABOO');
  const allergy = taboos.find((m) => /过敏|不耐受/.test(`${m.subject}${m.content}`));
  const pregnant = profile.memories.find(isPregnancyMemory);

  // 时机信号：当前客户名下的复购到期任务
  const repurchase = currentTask && currentTask.taskType === 'REPURCHASE' ? currentTask : null;
  const repurchaseDays = repurchase ? daysSince(repurchase.fulfilledAt) : null;

  // 引用池：最近的客户原话（心理类规则的证据来源）
  const sessions = evidence
    .filter((e) => e.kind === 'SESSION')
    .slice(0, 2)
    .map((e) => e.id);
  const tabooRefs = taboos.map((m) => `mem-${m.id}`);
  const withTaboo = (base: string[]): string[] =>
    taboos.length ? [...base, ...tabooRefs.slice(0, 1)].slice(0, 3) : base.slice(0, 3);
  const avoidTail = allergy ? `避开${allergy.subject}。` : '';

  const { lamp, lampText } = computeLamp(profile, category, taboos, currentTask, repurchase);

  // ① 转人工：结论直接是接管，不出话术
  if (currentTask?.taskType === 'ESCALATION') {
    const s = currentTask.summary;
    return {
      headline: '她在等人工，先接管',
      detail: `${s?.aiAnswered ? `AI 已答：${clip(s.aiAnswered, 60)}。` : ''}${
        s?.suggestedAction ?? '先把她的顾虑接住，再给下一步。'
      }`,
      gear: 'STEADY',
      lamp,
      lampText,
      refs: withTaboo([`task-${currentTask.id}`]),
    };
  }

  // ② 投诉：先给处理路径，本轮不谈成交
  if (category === 'COMPLAINT') {
    return {
      headline: '先接住火气，别解释',
      detail: '投诉优先处理：给一个明确的处理路径和时间点，这一轮不谈成交。',
      gear: 'STEADY',
      lamp,
      lampText,
      refs: withTaboo(sessions),
    };
  }

  // ③ 安全顾虑 / 孕产场景：只给可验证依据，不下医学结论
  if (category === 'SAFETY_CONCERN' || pregnant) {
    const what = pregnant ? `${pregnant.subject}` : '安全性';
    return {
      headline: '先给依据，别下结论',
      detail: `她担心的是${what}。发官方成分表或检测报告，不做医学结论，再问要不要小样。${avoidTail}`,
      gear: 'STEADY',
      lamp,
      lampText,
      refs: withTaboo(sessions),
    };
  }

  // ④ 情绪偏高：先接情绪，不加时限
  if (psych && psych.anxiety >= 0.65) {
    return {
      headline: '先接住情绪，别催',
      detail: `她现在偏急（焦虑 ${fmtScore(psych.anxiety)}）。先复述她的担心，再给一个具体办法，别加时限。${avoidTail}`,
      gear: 'STEADY',
      lamp,
      lampText,
      refs: withTaboo(sessions),
    };
  }

  // ⑤ 信任不足：给证据，不承诺
  if (psych && psych.trust <= 0.4) {
    return {
      headline: '先给证据，别承诺',
      detail: `信任还没建立（${fmtScore(
        psych.trust,
      )}）。给检测报告、成分表或同类案例，不承诺效果。${avoidTail}`,
      gear: 'CLARIFY',
      lamp,
      lampText,
      refs: withTaboo(sessions),
    };
  }

  // ⑥ 价格敏感：拆价值，不直接让价
  if (psych && psych.priceSensitivity >= 0.7) {
    return {
      headline: '先拆价值，别让价',
      detail: `她对价格敏感（${fmtScore(
        psych.priceSensitivity,
      )}）。把价值拆开讲、给一个对比，别一上来就让价。${avoidTail}`,
      gear: 'CLARIFY',
      lamp,
      lampText,
      refs: withTaboo(sessions),
    };
  }

  // ⑦ 复购到期：时机已到，可以推
  if (repurchase) {
    return {
      headline: '复购窗口到了，可以推',
      detail: `${repurchase.productName ?? '上次买的那件'}已经 ${
        repurchaseDays ?? '些'
      } 天，按消耗周期该补了。给一个实在理由，别硬催。${avoidTail}`,
      gear: 'ADVANCE',
      lamp,
      lampText,
      refs: withTaboo([`task-${repurchase.id}`]),
    };
  }

  // ⑧ 收口窗口：意向明确 + 信任够 + 不急
  const level = profile.contact.intentLevel;
  if (
    (level === 'HIGH' || level === 'CLOSING') &&
    psych &&
    psych.trust >= 0.6 &&
    psych.anxiety < 0.5
  ) {
    return {
      headline: '窗口到了，可以收口',
      detail: '她意向明确、信任也够。给一个真实可查的理由和一个明确动作，别拖。',
      gear: 'ADVANCE',
      lamp,
      lampText,
      refs: withTaboo(sessions),
    };
  }

  // ⑨ 兜底：按读到的类别分叉——没读到就不替她断言
  // （合并流 brief 缺失时这段就是降级展示位，写错比写空更坑）
  if (category === 'USAGE_CONSULTATION') {
    return {
      headline: '说清适用人群，别绕',
      detail: `她在问用法和适配。讲清成分、适用人群与使用方式，给一个低成本下一步。${avoidTail}`,
      gear: 'CLARIFY',
      lamp,
      lampText,
      refs: withTaboo(sessions),
    };
  }
  if (category === 'OBJECTION_PRICE') {
    return {
      headline: '她在算账，把价值拆开',
      detail: `价格问出口了但不算敏感。把价值拆成可比较的部分，给一个实在理由，别直接让价。${avoidTail}`,
      gear: 'CLARIFY',
      lamp,
      lampText,
      refs: withTaboo(sessions),
    };
  }
  return {
    headline: '先把她的问题问出来',
    detail: `没读出她在问什么（意图未归类）。这一轮不推产品：先用一句话把她的具体问题定下来，再接。${avoidTail}`,
    gear: 'STEADY',
    lamp,
    lampText,
    refs: withTaboo(sessions),
  };
}
