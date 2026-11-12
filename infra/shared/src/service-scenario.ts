import { z } from 'zod';

/**
 * 服务场景（ServiceScenario）——服务动态/跟进任务触发与文案的配置化（P1，2026-11-11 拍板）。
 *
 * 架构约定（「场景注册表」不是「规则引擎」）：
 * - 场景 key 是白名单枚举，执行器在代码里注册（派生 hook），管理端不可新增场景、
 *   不可改 key/触发方式；可配的只有：启停 / 偏移天数 / 可见窗口 / 对外文案模板。
 * - 模板语法：`{{var}}` 占位替换 + `{{#var}}…{{/var}}` 真值条件块（变量非空才保留，
 *   不支持嵌套/else/循环——刻意受限，防演变成 DSL）。
 * - 文案真理源：模板渲染发生在**派生时**（落库快照），商家改模板只影响未来提醒，
 *   已发出的历史行不可变（审计一致性）。
 * - 渲染器在此 SSOT 导出：API 派生与 Admin 编辑预览走同一实现。
 */

// ─── 场景 key 白名单 ───────────────────────────────────────────────

export const SERVICE_SCENARIO_KEYS = [
  'LOGISTICS_SHIPPED',
  'LOGISTICS_DELIVERED',
  'REPURCHASE_WINDOW',
  'ADVISOR_ACTION',
  'TASK_REPURCHASE',
] as const;

export type ServiceScenarioKey = (typeof SERVICE_SCENARIO_KEYS)[number];

export const ServiceScenarioKeySchema = z.enum(SERVICE_SCENARIO_KEYS);

/** 触发类型（P1 全部 EVENT 锚定业务节点；PERIODIC/DATE 为 P3 展示位） */
export const SERVICE_SCENARIO_TRIGGER_KINDS = ['EVENT', 'PERIODIC', 'DATE'] as const;
export type ServiceScenarioTriggerKind = (typeof SERVICE_SCENARIO_TRIGGER_KINDS)[number];

// ─── 模板渲染器（API 派生 / Admin 预览共用）────────────────────────

/**
 * 渲染场景模板：先展开条件块（变量真值才保留块体），再替换占位符（缺失→空串），
 * 最后清理空段残留（多余空白、悬空逗号/句号、句首标点）。
 * 纯函数无依赖，两端（api/admin）同源。
 */
export function renderScenarioTemplate(
  tpl: string,
  vars: Record<string, string | null | undefined>,
): string {
  let out = tpl.replace(
    /\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g,
    (_m, key: string, inner: string) => (vars[key] ? inner : ''),
  );
  out = out.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => vars[key] ?? '');
  return out
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/，\s*，+/g, '，')
    .replace(/。\s*。+/g, '。')
    .replace(/^[，。、；\s]+/, '')
    .replace(/[，、；\s]+(。|$)/, '$1')
    .trim();
}

/** 提取模板引用的变量名（含条件块），用于保存时校验白名单 */
export function extractTemplateVars(tpl: string): string[] {
  const names = new Set<string>();
  for (const m of tpl.matchAll(/\{\{#?(\w+)\}\}/g)) names.add(m[1]);
  return [...names];
}

// ─── 场景默认定义（seed 源 + 代码兜底）────────────────────────────

export interface ServiceScenarioDef {
  key: ServiceScenarioKey;
  /** 管理端展示名 */
  name: string;
  triggerKind: ServiceScenarioTriggerKind;
  /** 触发节点说明（展示用，如「订单发货时」） */
  eventType: string;
  /**
   * 偏移天数语义随场景：
   * REPURCHASE_WINDOW=提前浮现天数（复购周期前 N 天出现，默认 7）；
   * TASK_REPURCHASE=发货后排期天数；即时场景为 null。
   */
  offsetDays: number | null;
  /** 提醒可见窗口天数（过期后不再展示并清理）；长期留档场景为 null */
  windowDays: number | null;
  titleTemplate: string;
  bodyTemplate: string;
  /** 模板可用变量白名单（管理端编辑校验 + 预览样例值 key） */
  vars: readonly string[];
  /** 对内说明：这个场景什么时候触发、变量从哪来 */
  internalNote: string;
}

export const SERVICE_SCENARIO_DEFAULTS: Record<ServiceScenarioKey, ServiceScenarioDef> = {
  LOGISTICS_SHIPPED: {
    key: 'LOGISTICS_SHIPPED',
    name: '发货提醒',
    triggerKind: 'EVENT',
    eventType: 'order.shipped（管理员发货）',
    offsetDays: null,
    windowDays: 30,
    titleTemplate: '{{productName}}已发出',
    bodyTemplate:
      '{{shipCompany}}{{#shipNo}}运单号 {{shipNo}}{{/shipNo}}，留意取件。到货后我会告诉你怎么用效果最好',
    vars: ['productName', 'shipCompany', 'shipNo'],
    internalNote:
      '管理员标记发货时立即推送。productName=商品名（缺失回落「你的包裹」），shipCompany=快递公司，shipNo=运单号（无单号时条件块自动省略）。',
  },
  LOGISTICS_DELIVERED: {
    key: 'LOGISTICS_DELIVERED',
    name: '收货使用指引',
    triggerKind: 'EVENT',
    eventType: 'order.completed（确认收货/微信侧完成）',
    offsetDays: null,
    windowDays: 30,
    titleTemplate: '{{productName}}到啦，这样用效果最好',
    bodyTemplate: '{{tip}}。更多细节点开看，用着有任何问题随时问我',
    vars: ['productName', 'tip'],
    internalNote:
      '确认收货时立即推送。tip=从商品描述提取的使用要点行（商家手写内容，无命中回落通用指引）。点击直达商品详情页。',
  },
  REPURCHASE_WINDOW: {
    key: 'REPURCHASE_WINDOW',
    name: '复购窗口提醒',
    triggerKind: 'EVENT',
    eventType: 'order.completed + 周期偏移',
    offsetDays: 7,
    windowDays: 30,
    titleTemplate: '{{productName}}是不是快用完了？',
    bodyTemplate: '按你的使用节奏差不多该备下一件了，点开我帮你加购，有疑问随时问我',
    vars: ['productName'],
    internalNote:
      '确认收货后按使用周期推算，提前 offsetDays 天浮现（周期=用户自填 cycleDays，未填走平台参数，默认 35 天）。点击直达商品详情页一步加购。送券能力接入前文案不提券。',
  },
  ADVISOR_ACTION: {
    key: 'ADVISOR_ACTION',
    name: '顾问跟进动态',
    triggerKind: 'EVENT',
    eventType: 'copilotTask.sent（销售任务标记已发送）',
    offsetDays: null,
    windowDays: null,
    titleTemplate: '顾问为你更新了服务',
    bodyTemplate: '{{serviceDesc}}',
    vars: ['serviceDesc'],
    internalNote:
      '销售在侧边栏把跟进任务标记「已发送」时推送，长期留档。serviceDesc=真实发送的话术（截 60 字）；无话术时按任务类型给对外模板。内部任务标题不透出。',
  },
  TASK_REPURCHASE: {
    key: 'TASK_REPURCHASE',
    name: '复购跟进任务排期',
    triggerKind: 'EVENT',
    eventType: 'order.shipped + 排期偏移',
    offsetDays: 35,
    windowDays: null,
    titleTemplate: '（对内任务，无对外文案）',
    bodyTemplate: '（对内任务，无对外文案）',
    vars: [],
    internalNote:
      '发货后在销售侧边栏生成复购跟进任务，排期=发货日+offsetDays 天（offsetDays=0 或停用则不再排期）。此场景不产生客户提醒，产出是 B 端销售待办。',
  },
};

// ─── 管理端更新契约 ────────────────────────────────────────────────

/** 模板字符串校验：非空、长度上限、变量必须在场景白名单内（防写出渲染不出的模板） */
function templateSchema(vars: readonly string[]) {
  return z
    .string()
    .min(1)
    .max(200)
    .superRefine((tpl, ctx) => {
      const unknown = extractTemplateVars(tpl).filter((v) => !vars.includes(v));
      if (unknown.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `模板含未知变量：${unknown.join('、')}（可用：${vars.join('、') || '无'}）`,
        });
      }
      // 条件块语法配对（开闭数量一致）
      const opens = (tpl.match(/\{\{#(\w+)\}\}/g) ?? []).length;
      const closes = (tpl.match(/\{\{\/(\w+)\}\}/g) ?? []).length;
      if (opens !== closes) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '条件块 {{#var}}…{{/var}} 未配对' });
      }
    });
}

/** 偏移/窗口天数：0=关闭复购浮现/排期（语义随场景），上限 365 防呆 */
const daysSchema = z.number().int().min(0).max(365);

/**
 * 服务场景更新 schema 工厂（管理端唯一写入口）：按场景 key 绑定该场景的变量白名单，
 * 模板校验（未知变量/条件块配对）在 schema 层完成。
 * 只放行启停/偏移/窗口/文案模板——key/触发方式/白名单不可改（场景注册表红线）。
 */
export function makeUpdateServiceScenarioSchema(key: ServiceScenarioKey) {
  const def = SERVICE_SCENARIO_DEFAULTS[key];
  return z
    .object({
      enabled: z.boolean().optional(),
      offsetDays: daysSchema.optional(),
      windowDays: daysSchema.optional(),
      titleTemplate: templateSchema(def.vars).optional(),
      bodyTemplate: templateSchema(def.vars).optional(),
    })
    .strict();
}

export type UpdateServiceScenarioInput = {
  enabled?: boolean;
  offsetDays?: number;
  windowDays?: number;
  titleTemplate?: string;
  bodyTemplate?: string;
};

// ─── 管理端预览样例值（渲染演示用，非真实客户数据）─────────────────

export const SERVICE_SCENARIO_SAMPLES: Record<ServiceScenarioKey, Record<string, string>> = {
  LOGISTICS_SHIPPED: {
    productName: '氨基酸温和洁面蜜',
    shipCompany: '顺丰速运',
    shipNo: 'SF13880001',
  },
  LOGISTICS_DELIVERED: {
    productName: '山椒素舒安精华液',
    tip: '晚上洁面后使用，白天必须严格配合防晒',
  },
  REPURCHASE_WINDOW: { productName: '山椒素舒安精华液' },
  ADVISOR_ACTION: { serviceDesc: '顾问看了你的使用进度，为你留了回购建议' },
  TASK_REPURCHASE: {},
};

// ─── C 端 DTO（管理端列表展示形状，由 API 路由组装）────────────────

export interface ServiceScenarioDTO {
  id: string;
  key: ServiceScenarioKey;
  name: string;
  triggerKind: ServiceScenarioTriggerKind;
  eventType: string;
  offsetDays: number | null;
  windowDays: number | null;
  enabled: boolean;
  titleTemplate: string;
  bodyTemplate: string;
  internalNote: string;
  vars: readonly string[];
  /** 管理端预览样例值（渲染演示用，非真实客户数据） */
  sampleVars: Record<string, string>;
  updatedAt: string;
}
