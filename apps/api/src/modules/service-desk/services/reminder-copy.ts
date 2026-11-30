import {
  SERVICE_SCENARIO_DEFAULTS,
  renderScenarioTemplate,
  type ServiceScenarioKey,
} from '@meiliclub/shared';

/**
 * 服务动态对外文案（C 端客户视角）——「变量构建层」。
 * 模板与渲染器 SSOT 在 @meiliclub/shared/service-scenario（API 派生与 Admin 预览同源）；
 * 本文件只负责业务变量预处理（fallback、使用要点提取、话术优先级），
 * 以及场景行缺失时的默认渲染兜底（DB 未 seed 也能派生）。
 * 红线 7：纯模板拼接真实快照，不经 LLM、不虚构（没送券不提券）。
 */

/** 对外截断：超长快照（话术/使用说明）收口折行 */
function clamp(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max)}…`;
}

/** 收掉句尾句读（拼接方统一补句号，避免「。。」） */
function stripTrailingPunct(text: string): string {
  return text.replace(/[。．.!！，,、；;\s]+$/, '');
}

/**
 * 使用要点提取：从商品描述逐行找「使用/建议/注意…」行（商家手写内容，非编造）；
 * 无命中回落通用指引。seed 实测：p01 命中「注意：山椒素不是防晒剂…」、
 * p02 命中「晚上洁面后使用，白天必须严格配合防晒」、p04 命中「首次使用建议耳后小范围试用…」。
 */
export function extractUsageTip(description?: string | null): string {
  if (!description) return '先按包装内的说明熟悉使用步骤';
  const line = description
    .split(/\n+/)
    .map((l) => l.trim())
    .find((l) => l && /使用|建议|注意|避免|间隔|防晒|洁面|试用/.test(l));
  return line ? clamp(line, 50) : '先按包装内的说明熟悉使用步骤';
}

// ─── 场景变量构建（fallback 全部收敛在变量层，模板保持干净）──────────

export function shippedVars(facts: {
  productName?: string | null;
  shipCompany?: string | null;
  shipNo?: string | null;
}): Record<string, string> {
  return {
    productName: facts.productName || '你的包裹',
    shipCompany: facts.shipCompany || '快递',
    shipNo: facts.shipNo || '',
  };
}

export function deliveredVars(facts: {
  productName?: string | null;
  description?: string | null;
}): Record<string, string> {
  return {
    productName: facts.productName || '你的好物',
    tip: stripTrailingPunct(extractUsageTip(facts.description)),
  };
}

export function repurchaseVars(facts: { productName?: string | null }): Record<string, string> {
  return { productName: facts.productName || '上次的好物' };
}

/** 顾问跟进：优先真实发送的话术（payload.suggestText 生来就是客户语言），
 * 无话术按任务类型给对外模板；内部任务标题（销售口径）不透出。 */
const ADVISOR_TASK_COPY: Record<string, string> = {
  REPURCHASE: '顾问看了你的使用进度，为你留了回购建议',
  FOLLOW_UP: '顾问刚跟进了一次你的情况，有需要随时找 TA',
  ESCALATION: '顾问已接手你的专属服务，接下来由 TA 为你跟进',
};

export function advisorVars(
  suggestText?: string | null,
  taskType?: string | null,
): Record<string, string> {
  return {
    serviceDesc: suggestText
      ? clamp(suggestText, 60)
      : (taskType && ADVISOR_TASK_COPY[taskType]) || '顾问刚为你完成了一次跟进',
  };
}

// ─── 场景渲染（场景行优先 → shared 默认模板兜底）────────────────────

/** 场景行形状（user-reminder.service 传 prisma 行；null = 库无配置走默认） */
export interface ScenarioTemplates {
  titleTemplate: string;
  bodyTemplate: string;
}

export function renderScenarioCopy(
  key: ServiceScenarioKey,
  scenario: ScenarioTemplates | null,
  vars: Record<string, string>,
): { title: string; body: string } {
  const def = SERVICE_SCENARIO_DEFAULTS[key];
  return {
    title: renderScenarioTemplate(scenario?.titleTemplate || def.titleTemplate, vars),
    body: renderScenarioTemplate(scenario?.bodyTemplate || def.bodyTemplate, vars),
  };
}

// ─── 默认渲染快捷方式（场景行缺失的兜底 + 单测锚点）─────────────────

export function shippedCopy(facts: {
  productName?: string | null;
  shipCompany?: string | null;
  shipNo?: string | null;
}): { title: string; body: string } {
  return renderScenarioCopy('LOGISTICS_SHIPPED', null, shippedVars(facts));
}

export function deliveredCopy(facts: {
  productName?: string | null;
  description?: string | null;
}): { title: string; body: string } {
  return renderScenarioCopy('LOGISTICS_DELIVERED', null, deliveredVars(facts));
}

export function repurchaseCopy(facts: { productName?: string | null }): {
  title: string;
  body: string;
} {
  return renderScenarioCopy('REPURCHASE_WINDOW', null, repurchaseVars(facts));
}

export function advisorCopy(
  suggestText?: string | null,
  taskType?: string | null,
): {
  title: string;
  body: string;
} {
  return renderScenarioCopy('ADVISOR_ACTION', null, advisorVars(suggestText, taskType));
}
