import { z } from 'zod';
import { OUTBOX_EVENT_TYPES } from './itemcode/open-mall-contract.js';

// ============================================
// 员工端任务面（B-P1 / D1）——前后端共享契约 SSOT
//
// 拆分方案 §4.1/§4.3：copilot_tasks 放宽到任意主体；任务规则是「登记表」，
// 事件白名单与处理逻辑写在代码（本文件的 STAFF_TASK_RULE_DEFS），数据库行只
// 承载启停/延迟/标题模板/派给谁。
// ============================================

/** 任务展示面：WECOM_SIDEBAR = 存量企微侧栏；STAFFAPP = 员工端新增任务 */
export const STAFF_TASK_SURFACES = ['WECOM_SIDEBAR', 'STAFFAPP'] as const;
export const StaffTaskSurfaceSchema = z.enum(STAFF_TASK_SURFACES);
export type StaffTaskSurface = (typeof STAFF_TASK_SURFACES)[number];

/** 主体类型（String 落库 + 本枚举收敛，避免每加一个主体就吃枚举 migration） */
export const STAFF_TASK_SUBJECT_TYPES = [
  'CONTACT',
  'USER',
  'TRANSFER',
  'RECEIPT',
  'RETURN',
  'WARNING',
  'CONTENT',
  'ORDER',
  'OTHER',
] as const;
export const StaffTaskSubjectTypeSchema = z.enum(STAFF_TASK_SUBJECT_TYPES);
export type StaffTaskSubjectType = (typeof STAFF_TASK_SUBJECT_TYPES)[number];

/** 员工端任务类型（schema.prisma CopilotTaskType 的员工端子集，值一一对应） */
export const STAFF_TASK_TYPES = [
  'RECEPTION_PREP', // 接待准备（领到店券）
  'AFTERSALE_VISIT', // 售后回访（到店核销 + 顾客领分顾客域复用）
  'RECEIVE_PENDING', // 待收货（流转单发出）
  'RECEIVE_AUTO_SOON', // 即将自动收货
  'RECEIPT_ABNORMAL', // 异常单待处理
  'RETURN_VISIT', // 退货回访
  'RETURN_ESCALATION', // 退回上级（质量问题）
  'STOCK_WARNING', // 库存预警
  'STOCK_MIXED_CHECK', // 窜货核查
  'STAFF_FOLLOW_UP', // 员工端手建/通用跟进
  // ─── M3-R 顾客回访类（2026-12-08，拆分方案 §4.3 顾客的任务规则表）───
  'NEW_CUSTOMER_VISIT', // 新客回访（首次领分）
  'REPURCHASE_REMIND', // 复购提醒（领分后 45 天）
  'PERFORMANCE_VISIT', // 业绩回访（美导登记业绩后）
  'PERFORMANCE_DEADLINE', // 业绩登记到期（窗口将到期扫描）
  'SKIN_TEST_VISIT', // 测肤回访
  'SHIPMENT_FOLLOWUP', // 发货后跟进
] as const;
export const StaffTaskTypeSchema = z.enum(STAFF_TASK_TYPES);
export type StaffTaskType = (typeof STAFF_TASK_TYPES)[number];

/** 任务来源类型（schema.prisma CopilotTaskSourceType 的员工端子集） */
export const STAFF_TASK_SOURCE_TYPES = ['ITEMCODE_EVENT', 'MALL_EVENT', 'STAFF_MANUAL'] as const;
export const StaffTaskSourceTypeSchema = z.enum(STAFF_TASK_SOURCE_TYPES);
export type StaffTaskSourceType = (typeof STAFF_TASK_SOURCE_TYPES)[number];

/** 结果登记：
 * - 顾客类任务（CUSTOMER）：未接通 / 已联系 / 有意向 / 已复购；
 * - 非顾客类任务（GOODS / PERFORMANCE / GENERIC）：进行中 / 已完成 / 已取消。
 * 值域由 GET /tasks/:id 的 resultOptions 按任务分类下发，complete 按分类校验。 */
export const STAFF_TASK_OUTCOMES = [
  'NOT_REACHED',
  'CONTACTED',
  'INTERESTED',
  'REPURCHASED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
] as const;
export const StaffTaskOutcomeSchema = z.enum(STAFF_TASK_OUTCOMES);
export type StaffTaskOutcome = (typeof STAFF_TASK_OUTCOMES)[number];
export const STAFF_TASK_OUTCOME_LABELS: Record<StaffTaskOutcome, string> = {
  NOT_REACHED: '未接通',
  CONTACTED: '已联系',
  INTERESTED: '有意向',
  REPURCHASED: '已复购',
  IN_PROGRESS: '进行中',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
};

/** 顾客类任务允许登记的结果（沿用原四值） */
export const STAFF_CUSTOMER_TASK_OUTCOMES = [
  'NOT_REACHED',
  'CONTACTED',
  'INTERESTED',
  'REPURCHASED',
] as const;
/** 非顾客类任务允许登记的结果 */
export const STAFF_GENERIC_TASK_OUTCOMES = ['IN_PROGRESS', 'COMPLETED', 'CANCELLED'] as const;

/** 派给谁（登记表的 assignTo）。
 * M3-R 加 GUIDE：按 payload.guideExtId（mono user_guide.id）匹配 staff_accounts.identities
 * 的 guide 身份 → staffAccountId；匹配不到回落事件范围标记（dealerExternalId）。 */
export const STAFF_TASK_ASSIGN_TOS = ['STORE', 'EXPERT', 'DEALER', 'HQ', 'GUIDE'] as const;
export const StaffTaskAssignToSchema = z.enum(STAFF_TASK_ASSIGN_TOS);
export type StaffTaskAssignTo = (typeof STAFF_TASK_ASSIGN_TOS)[number];

/** 派给谁展示标签（admin 规则表 / 说明文案共用） */
export const STAFF_TASK_ASSIGN_TO_LABELS: Record<StaffTaskAssignTo, string> = {
  STORE: '门店',
  EXPERT: '美容师',
  DEALER: '经销商',
  HQ: '总部',
  GUIDE: '美导',
};

/**
 * 微信静默注册生成的占位用户名（wx_<openid>）：不可当顾客名展示。
 * 与 admin customer-display 的 isWechatPlaceholderUsername 同口径。
 */
export function isWechatPlaceholderName(value?: string | null): boolean {
  const t = value?.trim();
  return !!t && t.startsWith('wx_');
}

/**
 * 顾客称呼归一：空串 / wx_ 占位 → undefined，调用方按语境兜底（如「顾客」）。
 * 顾客有真名（昵称）优先展示，绝不让原始微信 id 进入任务标题 / 早报 / 模型上下文。
 */
export function sanitizeCustomerName(value?: string | null): string | undefined {
  const t = value?.trim();
  if (!t || isWechatPlaceholderName(t)) return undefined;
  return t;
}

/** 清理文本里遗留的 wx_<openid> 占位串（历史任务标题 / 模型复读），替换为兜底称呼 */
export function scrubWechatPlaceholder(value: string, fallback?: string): string;
export function scrubWechatPlaceholder(
  value: null | undefined,
  fallback?: string,
): null | undefined;
export function scrubWechatPlaceholder(
  value: string | null | undefined,
  fallback = '顾客',
): string | null | undefined {
  if (typeof value !== 'string') return value;
  return value.replace(/wx_[A-Za-z0-9_-]{4,}/g, fallback);
}

/** 规则动作：逻辑在代码，登记表只标 CREATE/CLOSE */
export const STAFF_TASK_RULE_ACTIONS = ['CREATE', 'CLOSE'] as const;
export const StaffTaskRuleActionSchema = z.enum(STAFF_TASK_RULE_ACTIONS);
export type StaffTaskRuleAction = (typeof STAFF_TASK_RULE_ACTIONS)[number];

// ─── 一物一码入站事件类型（推进计划 §六.9 + M3-R 顾客类）───────────────────
//
// 以 open-mall-contract.ts 的 OUTBOX_EVENT_TYPES 为唯一名字（无 itemcode. 前缀）；
// mono 只发这 13 个本名，商城规则键与收件箱都直接用它，不设别名。
// 新类型必须先在 infra/shared/src/event-catalog.ts 登记，否则 emit 静默丢弃。
// ============================================
export const ITEMCODE_EVENT_TYPES = [
  OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
  OUTBOX_EVENT_TYPES.TRANSFER_CONFIRMED,
  OUTBOX_EVENT_TYPES.TRANSFER_NEAR_AUTO_CONFIRM,
  OUTBOX_EVENT_TYPES.TRANSFER_REVOKED,
  OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_REPORTED,
  OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_RESOLVED,
  OUTBOX_EVENT_TYPES.RETURN_REGISTERED,
  OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED,
  // M3-R 顾客类（收件箱白名单；staff.deactivated 直处理，不进规则登记表）
  OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED,
  OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST,
  OUTBOX_EVENT_TYPES.PERFORMANCE_REGISTERED,
  OUTBOX_EVENT_TYPES.PERFORMANCE_WINDOW_EXPIRING,
  OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED,
  // D5-A 员工积分（收件箱直处理入账，不进规则登记表）
  OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED,
  // 组织人员主数据投影（收件箱直处理 upsert，不进规则登记表）
  OUTBOX_EVENT_TYPES.ORG_PROJECTION,
] as const;
export const ItemcodeEventTypeSchema = z.enum(ITEMCODE_EVENT_TYPES);
export type ItemcodeEventType = (typeof ITEMCODE_EVENT_TYPES)[number];

/** 走规则登记表的顾客类入站事件（staff.deactivated 由收件箱直处理，不在此列） */
export const ITEMCODE_CUSTOMER_RULE_EVENTS = [
  OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED,
  OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST,
  OUTBOX_EVENT_TYPES.PERFORMANCE_REGISTERED,
  OUTBOX_EVENT_TYPES.PERFORMANCE_WINDOW_EXPIRING,
] as const;

/** 商城本地事件（D1 两条 + M3-R 测肤回访/发货后跟进） */
export const STAFF_LOCAL_RULE_EVENTS = [
  'coupon.store_visit_claimed',
  'order.store_visit_fulfilled',
  'behavior.skin_test_completed',
  'order.shipped',
] as const;
export type StaffLocalRuleEvent = (typeof STAFF_LOCAL_RULE_EVENTS)[number];

/**
 * 顾客回访类规则事件键（历史白名单，保留供兼容/测试引用）。
 * 后台配置页现行可见范围为 STAFF_TASK_RULE_EVENT_TYPES（全部走规则表的事件），
 * 货规则族与顾客回访类均已纳入登记表可编辑范围。
 */
export const STAFF_CUSTOMER_RULE_EVENT_TYPES = [
  OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED,
  OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST,
  OUTBOX_EVENT_TYPES.PERFORMANCE_REGISTERED,
  OUTBOX_EVENT_TYPES.PERFORMANCE_WINDOW_EXPIRING,
  'behavior.skin_test_completed',
  'order.shipped',
] as const;
export type StaffCustomerRuleEventType = (typeof STAFF_CUSTOMER_RULE_EVENT_TYPES)[number];

/** 事件白名单键：本地 + 全部入站（都登记进 EVENT_CATALOG） */
export const STAFF_TASK_EVENT_TYPES = [
  ...STAFF_LOCAL_RULE_EVENTS,
  ...ITEMCODE_EVENT_TYPES,
] as const;
export const StaffTaskEventTypeSchema = z.enum(STAFF_TASK_EVENT_TYPES);
export type StaffTaskEventType = (typeof STAFF_TASK_EVENT_TYPES)[number];

/** 规则登记表 eventType（本地 + 入站事件；staff.deactivated/staff.points_changed 由收件箱直处理，不进规则表） */
export const STAFF_TASK_RULE_EVENT_TYPES = [
  ...STAFF_LOCAL_RULE_EVENTS,
  ...ITEMCODE_EVENT_TYPES.filter(
    (t) =>
      t !== OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED &&
      t !== OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED &&
      t !== OUTBOX_EVENT_TYPES.ORG_PROJECTION,
  ),
] as const;
export type StaffTaskRuleEventType = (typeof STAFF_TASK_RULE_EVENT_TYPES)[number];

// ─── 规则登记表定义（代码侧真源；seed 从这里 upsert 行）────────────────────
export interface StaffTaskRuleDef {
  eventType: StaffTaskRuleEventType;
  name: string;
  /** 逻辑在代码：CREATE 建任务 / CLOSE 按关单键关闭未完成任务 */
  action: StaffTaskRuleAction;
  /** CREATE：生成的任务类型 */
  taskType?: StaffTaskType;
  /** CLOSE：关闭哪些任务类型 */
  closeTaskTypes?: StaffTaskType[];
  subjectType: StaffTaskSubjectType;
  /** 派给谁；解析优先级恒为「美容师 → 门店」 */
  assignTo: StaffTaskAssignTo;
  delayMinutes: number;
  titleTemplate: string;
  /** 员工端点开任务卡时的跳转动作语义键（staffapp 白名单映射 URL） */
  actionKey?: string;
  priority: number;
  /** CLOSE：用 payload 的哪个键匹配任务的 subjectRef（关单键） */
  closeMatchKey?: string;
  description?: string;
}

const DAY_MINUTES = 24 * 60;

/**
 * 首批规则（拆分方案 §4.3 货表 + D1 计划 §三.2）：
 * - 顾客两条吃商城本地事件，立即生效；
 * - 货事件规则预置，等 mono D3 事件到达即生效。
 */
export const STAFF_TASK_RULE_DEFS: readonly StaffTaskRuleDef[] = [
  {
    eventType: 'coupon.store_visit_claimed',
    name: '到店券领取 → 接待准备',
    action: 'CREATE',
    taskType: 'RECEPTION_PREP',
    subjectType: 'USER',
    assignTo: 'EXPERT',
    delayMinutes: 0,
    titleTemplate: '{{customerName}} 领取了到店券，请准备接待（{{storeName}}）',
    actionKey: 'go_reception',
    priority: 20,
    description: '无延迟；派所选门店，美容师优先',
  },
  {
    eventType: 'order.store_visit_fulfilled',
    name: '到店券核销 → 售后回访',
    action: 'CREATE',
    taskType: 'AFTERSALE_VISIT',
    subjectType: 'USER',
    assignTo: 'EXPERT',
    delayMinutes: 2 * DAY_MINUTES,
    titleTemplate: '{{customerName}} 已到店核销，2 天后做售后回访',
    actionKey: 'go_customer',
    priority: 10,
    description: '延迟 2 天；美容师 → 门店',
  },
  {
    eventType: OUTBOX_EVENT_TYPES.TRANSFER_DISPATCHED,
    name: '流转单发出 → 待收货',
    action: 'CREATE',
    taskType: 'RECEIVE_PENDING',
    subjectType: 'TRANSFER',
    assignTo: 'STORE',
    delayMinutes: 0,
    titleTemplate: '流转单 {{transferNo}} 已发出，请安排收货',
    actionKey: 'go_transfer',
    priority: 20,
  },
  {
    eventType: OUTBOX_EVENT_TYPES.TRANSFER_NEAR_AUTO_CONFIRM,
    name: '即将自动收货 → 升级待收货',
    action: 'CREATE',
    taskType: 'RECEIVE_AUTO_SOON',
    subjectType: 'TRANSFER',
    assignTo: 'STORE',
    delayMinutes: 0,
    titleTemplate: '流转单 {{transferNo}} 即将自动收货，请尽快确认',
    actionKey: 'go_transfer',
    priority: 30,
    description: '同一单已有待收货任务时升级它，不新建',
  },
  {
    eventType: OUTBOX_EVENT_TYPES.TRANSFER_CONFIRMED,
    name: '流转单签收 → 关闭未完成任务',
    action: 'CLOSE',
    closeTaskTypes: ['RECEIVE_PENDING', 'RECEIVE_AUTO_SOON'],
    subjectType: 'TRANSFER',
    assignTo: 'STORE',
    delayMinutes: 0,
    titleTemplate: '流转单 {{transferNo}} 已签收',
    // mono 无独立异常单号，异常族 CLOSE 键与流转单族统一收敛到 transferId
    closeMatchKey: 'transferId',
    priority: 0,
  },
  {
    eventType: OUTBOX_EVENT_TYPES.TRANSFER_REVOKED,
    name: '流转单撤销 → 关闭未完成任务',
    action: 'CLOSE',
    closeTaskTypes: ['RECEIVE_PENDING', 'RECEIVE_AUTO_SOON'],
    subjectType: 'TRANSFER',
    assignTo: 'STORE',
    delayMinutes: 0,
    titleTemplate: '流转单 {{transferNo}} 已撤销',
    closeMatchKey: 'transferId',
    priority: 0,
  },
  {
    eventType: OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_REPORTED,
    name: '收货异常上报 → 异常单待处理',
    action: 'CREATE',
    taskType: 'RECEIPT_ABNORMAL',
    subjectType: 'RECEIPT',
    assignTo: 'DEALER',
    delayMinutes: 0,
    // mono 异常挂在 transfer.exceptionMeta，无独立异常单号 → 标题挂流转单号
    titleTemplate: '流转单 {{transferNo}} 收货异常待处理',
    actionKey: 'go_exception',
    priority: 30,
  },
  {
    eventType: OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_RESOLVED,
    name: '异常处理完成 → 关闭异常单',
    action: 'CLOSE',
    closeTaskTypes: ['RECEIPT_ABNORMAL'],
    subjectType: 'RECEIPT',
    assignTo: 'DEALER',
    delayMinutes: 0,
    titleTemplate: '流转单 {{transferNo}} 收货异常已处理',
    // CLOSE 键改用 transferId（异常无独立单号）；引擎另按 payload.resolvedAll 门控，
    // 部分解决（resolvedAll=false）不关任务，等全部补齐再关
    closeMatchKey: 'transferId',
    priority: 0,
  },
  {
    eventType: OUTBOX_EVENT_TYPES.RETURN_REGISTERED,
    name: '退货登记 → 退货回访',
    action: 'CREATE',
    taskType: 'RETURN_VISIT',
    subjectType: 'RETURN',
    assignTo: 'STORE',
    delayMinutes: 0,
    titleTemplate: '退货单 {{returnNo}} 已登记，请做退货回访',
    actionKey: 'go_return',
    priority: 20,
    description: '质量问题另加一条「退回上级」（引擎按 payload.qualityIssue 判定）',
  },
  {
    eventType: OUTBOX_EVENT_TYPES.STOCK_WARNING_CREATED,
    name: '库存预警 → 库存预警/窜货核查',
    action: 'CREATE',
    taskType: 'STOCK_WARNING',
    subjectType: 'WARNING',
    assignTo: 'DEALER',
    delayMinutes: 0,
    titleTemplate: '{{productName}} 库存预警（{{warningKind}}），请核查',
    actionKey: 'go_stock',
    priority: 20,
    description:
      '同一经销商同一产品只留一条（缺 productName 时按 warningId 去重，窜货每码一任务）；窜货（MIXED_SELL）改派总部',
  },
  // ─── M3-R 顾客回访类（拆分方案 §4.3 顾客的任务规则表；2026-12-08）───
  // 顾客事件不带 userId：引擎按 phone 唯一解析商城 User 挂 copilot_tasks.userId，
  // 解析不到照建（无 userId，走 dealerExternalId 范围标记）且镜像跳过；
  // 任务 payload 剥明文 phone（手机号红线）。同事件多规则靠 (eventType, taskType) 区分。
  {
    eventType: OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST,
    name: '新客回访 → 首次领分 1 天后',
    action: 'CREATE',
    taskType: 'NEW_CUSTOMER_VISIT',
    subjectType: 'USER',
    assignTo: 'STORE',
    delayMinutes: 1 * DAY_MINUTES,
    titleTemplate: '{{customerName}} 首次领取积分，请做新客回访',
    actionKey: 'go_customer',
    priority: 20,
    description: '延迟 1 天；派扫码所在门店',
  },
  {
    eventType: OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED,
    name: '售后回访 → 领分 2 天后',
    action: 'CREATE',
    taskType: 'AFTERSALE_VISIT',
    subjectType: 'USER',
    assignTo: 'EXPERT',
    delayMinutes: 2 * DAY_MINUTES,
    titleTemplate: '{{customerName}} 领取了积分（{{productName}}），2 天后做售后回访',
    actionKey: 'go_customer',
    priority: 10,
    description: '延迟 2 天；绑定美容师优先，无则门店（语义照到店券核销后访）',
  },
  {
    eventType: OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED,
    name: '复购提醒 → 领分 45 天后',
    action: 'CREATE',
    taskType: 'REPURCHASE_REMIND',
    subjectType: 'USER',
    assignTo: 'EXPERT',
    delayMinutes: 45 * DAY_MINUTES,
    titleTemplate: '{{customerName}} 距上次领分已 45 天，做复购跟进',
    actionKey: 'go_customer',
    priority: 10,
    description: '延迟 45 天；绑定美容师优先，无则门店',
  },
  {
    eventType: OUTBOX_EVENT_TYPES.PERFORMANCE_REGISTERED,
    name: '业绩回访 → 登记 3 天后',
    action: 'CREATE',
    taskType: 'PERFORMANCE_VISIT',
    subjectType: 'USER',
    assignTo: 'GUIDE',
    delayMinutes: 3 * DAY_MINUTES,
    titleTemplate: '{{customerName}} 的业绩已登记（{{productName}}），3 天后做回访',
    actionKey: 'go_customer',
    priority: 15,
    description: '派登记美导（guideExtId → staff_accounts guide 身份）；匹配不到回落门店范围',
  },
  {
    eventType: OUTBOX_EVENT_TYPES.PERFORMANCE_WINDOW_EXPIRING,
    name: '业绩登记到期提醒',
    action: 'CREATE',
    taskType: 'PERFORMANCE_DEADLINE',
    subjectType: 'USER',
    assignTo: 'GUIDE',
    delayMinutes: 0,
    titleTemplate: '{{productName}} 的业绩登记窗口即将到期（{{expiryDate}}），请尽快登记',
    // M4-C：详情页「去处理」跳业绩登记页（payload.codeValue 预填码）；原 go_customer 无处办
    actionKey: 'go_performance',
    priority: 30,
    description: '无延迟；派对应美导',
  },
  {
    eventType: 'behavior.skin_test_completed',
    name: '测肤回访 → 完成即派',
    action: 'CREATE',
    taskType: 'SKIN_TEST_VISIT',
    subjectType: 'USER',
    assignTo: 'EXPERT',
    delayMinutes: 0,
    titleTemplate: '{{customerName}} 完成了测肤，建议跟进解读报告',
    actionKey: 'go_customer',
    priority: 20,
    description: '无延迟；绑定美容师优先，无则门店（商城本地事件，主体 userId）',
  },
  {
    eventType: 'order.shipped',
    name: '发货后跟进 → 发货 1 天后',
    action: 'CREATE',
    taskType: 'SHIPMENT_FOLLOWUP',
    subjectType: 'ORDER',
    assignTo: 'EXPERT',
    delayMinutes: 1 * DAY_MINUTES,
    titleTemplate: '{{customerName}} 的订单已发货（{{productName}}），1 天后跟进物流与使用',
    actionKey: 'go_customer',
    priority: 10,
    description: '延迟 1 天；前置顾客已绑定门店（无绑定 SKIPPED）；绑定美容师优先',
  },
];

// ─── 入站事件契约（POST /api/open/itemcode/events）─────────────────────────
/**
 * 载荷宽松解析：mono 侧字段以本字典声明的公共键为准，其余原样保留。
 *
 * M3-P0 契约修复（2026-12-08）：本字典按 mono 8 个 emit 点实发字段逐一对齐——
 * - id 类键放宽 z.union([string, number])：mono 历史载荷带数值 id（BaseEntity 自增），
 *   收件箱解析后经 normalizeItemcodePayload 统一转 string 再落库/消费，
 *   防止类型漂移把整包打成死信（looseObject 只放未声明键，声明键类型不符即拒）；
 * - mono 键名已对齐：transferNo/returnNo/qualityIssue/warningKind/dealerExternalId
 *   （mono 侧 warningType→warningKind 映射：STOCK_LOW→LOW、STOCK_HIGH→HIGH、CROSS_AREA→MIXED_SELL，
 *   对不上的值原样透传 → 本 enum 拒收 → 死信并在 processError 留值）；
 * - 其余 mono 观察字段（单据名称/计数/操作人等）一并声明，规则引擎不消费、仅供展示。
 */
/** 外部 id 数字键：主形态 number，兼容中台旧/字符串数字形态 */
const NumericIdSchema = z.union([z.number().int(), z.string().regex(/^\d+$/)]);

export const ItemcodeEventPayloadSchema = z.looseObject({
  // 单据 id（mono 自增主键；收件箱归一化成 string）
  transferId: z.union([z.string(), z.number()]).optional(),
  exceptionId: z.union([z.string(), z.number()]).optional(),
  returnId: z.union([z.string(), z.number()]).optional(),
  warningId: z.union([z.string(), z.number()]).optional(),
  // 单号/业务键
  transferNo: z.string().optional(),
  exceptionNo: z.string().optional(),
  returnNo: z.string().optional(),
  warningNo: z.string().optional(),
  warningKind: z.enum(['LOW', 'HIGH', 'MIXED_SELL']).optional(),
  qualityIssue: z.boolean().optional(),
  customerName: z.string().optional(),
  productName: z.string().optional(),
  storeName: z.string().optional(),
  storeId: z.string().optional(),
  dealerExternalId: z.number().int().optional(),
  dealerPath: z.array(z.number().int()).optional(),
  beauticianExternalId: z.number().int().optional(),
  staffAccountId: z.string().optional(),
  userId: z.string().optional(),
  // mono 实发观察字段（流转单族）
  brandId: z.number().nullable().optional(),
  fromDealerId: z.number().int().optional(),
  fromDealerName: z.string().optional(),
  toDealerId: z.number().int().optional(),
  toDealerName: z.string().optional(),
  productCount: z.number().int().optional(),
  boxCount: z.number().int().optional(),
  senderName: z.string().optional(),
  receiverName: z.string().optional(),
  receiptMode: z.string().optional(),
  revokeName: z.string().optional(),
  expectedConfirmDays: z.number().int().optional(),
  startTime: z.string().optional(),
  reporterName: z.string().optional(),
  description: z.string().optional(),
  underScannedCount: z.number().int().optional(),
  extraCodesCount: z.number().int().optional(),
  resolverName: z.string().optional(),
  resolvedAll: z.boolean().optional(),
  resolvedCount: z.number().int().optional(),
  // mono 实发观察字段（退货族；productId/soldDealerId/soldDealerName 实体可空）
  codeValue: z.string().optional(),
  productId: z.number().int().nullable().optional(),
  soldDealerId: z.number().int().nullable().optional(),
  soldDealerName: z.string().nullable().optional(),
  operatorName: z.string().optional(),
  // mono 实发观察字段（库存预警族）
  warningType: z.string().optional(),
  dealerName: z.string().optional(),
  detail: z.string().optional(),
  level: z.number().int().optional(),
  // ─── M3-R 顾客类事件族（契约键表 CUSTOMER_EVENT_PAYLOAD_CONTRACT，两仓 SSOT）───
  // 顾客明文手机号：只进收件箱落库与 events 镜像（DB 可存），
  // 任务 payload（copilot_tasks）由规则引擎经 stripCustomerPhone 剥除（LLM 上下文红线）。
  phone: z.string().optional(),
  isFirst: z.boolean().optional(),
  guidePhone: z.string().optional(),
  guideExtId: z.number().int().optional(),
  amountFen: z.number().int().optional(),
  periodLabel: z.string().optional(),
  /** yyyy-MM-dd（performance.window_expiring） */
  expiryDate: z.string().optional(),
  /** mono staff_staff.id（staff.deactivated 直处理键；可选：无 staff_staff 的纯 admin/expert 离职事件不带） */
  staffExtId: z.number().int().optional(),
  /** mono base_person.id（staff.deactivated 可选扩展键） */
  personExtId: NumericIdSchema.optional(),
  /** 一物一码 user_expert.id 列表（→ StoreStaff.externalId）；可选，容忍字符串数字数组 */
  expertExtIds: z.array(NumericIdSchema).optional(),
  /** 企微成员 userid 列表（→ Employee.wecomUserid）；可选 */
  wecomUserids: z.array(z.string().min(1)).optional(),
  // ─── D5-A 员工积分事件族（staff.points_changed；契约键表两仓 SSOT，
  //      mono open_mall_contract OUTBOX_PAYLOAD_CONTRACT 逐键对齐）───
  /** 一物一码身份类型 'guide' | 'expert'（销售积分当前恒为 expert） */
  identityType: z.enum(['guide', 'expert']).optional(),
  /** 身份外部编号（user_guide.id / user_expert.id，非 user_info.id） */
  identityExtId: z.number().int().optional(),
  /** 幂等凭证 id（挂起记录 id / RETURN 负流水 id / CLAIM 流水行 id / 核销凭证） */
  credentialId: z.string().optional(),
  /** 入账数额（扣回为负；商城允许扣成负余额，N6 口径） */
  amount: z.number().int().optional(),
  /** 一物一码来源类型（VERIFY 当前无生产者：核销不触发销售积分，2026-12-09 核实；
   *  CLAIM=直领到账，mono awardUserPointsInTx 单点覆盖三支路+电商派发，2026-12-09 补埋） */
  sourceType: z.enum(['CLAIM', 'VERIFY', 'ACTIVATE', 'RETURN']).optional(),
  /** 来源单据 id（挂起记录 / 退货单 / CLAIM 即流水行 id） */
  sourceId: z.string().optional(),
  // ─── org.projection 组织人员主数据投影（P1；细校验见 OrgProjectionPayloadSchema）───
  revision: z.string().optional(),
  generatedAt: z.string().optional(),
  full: z.boolean().optional(),
  members: z.array(z.unknown()).optional(),
  // ─── 商城本地规则事件族（order.shipped / behavior.skin_test_completed）───
  orderId: z.string().optional(),
  orderNo: z.string().optional(),
  reportId: z.string().optional(),
});
export type ItemcodeEventPayload = z.infer<typeof ItemcodeEventPayloadSchema>;

/**
 * staff.deactivated 直处理载荷校验（收件箱 itemcode-event-inbox 与契约单测共用）。
 * - staffExtId 可选：mono 对无 staff_staff 的纯 admin/expert 离职事件不带该键；
 * - 身份键至少一项：staffExtId / personExtId / expertExtIds 非空 / wecomUserids 非空，
 *   全无的载荷非法（收件箱落死信，不静默吞成空操作）；
 * - 旧载荷（仅 brandId/staffExtId/phone）仍合法。
 */
export const StaffDeactivatedPayloadSchema = z
  .object({
    staffExtId: z.number().int().positive().optional(),
    personExtId: z.number().int().positive().optional(),
    expertExtIds: z.array(z.number().int().positive()).optional(),
    wecomUserids: z.array(z.string().min(1)).optional(),
  })
  .refine(
    (p) =>
      p.staffExtId != null ||
      p.personExtId != null ||
      (p.expertExtIds?.length ?? 0) > 0 ||
      (p.wecomUserids?.length ?? 0) > 0,
    {
      message:
        'staff.deactivated 至少需要 staffExtId / personExtId / expertExtIds / wecomUserids 之一',
    },
  );
export type StaffDeactivatedPayload = z.infer<typeof StaffDeactivatedPayloadSchema>;

/** 需要从任务 payload 剥除的明文手机号键（手机号红线：LLM 上下文与端点输出打码） */
const CUSTOMER_PAYLOAD_PHONE_KEYS = ['phone', 'guidePhone'] as const;

/**
 * 任务侧载荷净化：剥明文手机号键（copilot_tasks.payload 不带明文 phone；
 * 收件箱落库与 events 镜像仍存原载荷）。顾客名快照先例照旧（customerName）。
 */
export function stripCustomerPhone(payload: ItemcodeEventPayload): ItemcodeEventPayload {
  const out = { ...(payload as Record<string, unknown>) };
  for (const key of CUSTOMER_PAYLOAD_PHONE_KEYS) {
    delete out[key];
  }
  return out as ItemcodeEventPayload;
}

/** id 类声明键（mono 数值 id 容忍 → 归一化 string） */
const ITEMCODE_PAYLOAD_ID_KEYS = ['transferId', 'exceptionId', 'returnId', 'warningId'] as const;

/** 外部数字 id 声明键（字符串数字形态 → 归一化 number） */
const ITEMCODE_PAYLOAD_NUMERIC_ID_KEYS = ['personExtId'] as const;

function toNumericId(value: unknown): unknown {
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    return Number(value);
  }
  return value;
}

/**
 * 入站载荷 id 归一化：数值 id 键统一转 string，数字外部 id（personExtId/expertExtIds）
 * 统一转 number，再落库/消费。不依赖校验结果（对任意对象安全）。
 */
export function normalizeItemcodePayload(payload: unknown): Record<string, unknown> {
  if (typeof payload !== 'object' || payload === null) {
    return {};
  }
  const out: Record<string, unknown> = { ...(payload as Record<string, unknown>) };
  for (const key of ITEMCODE_PAYLOAD_ID_KEYS) {
    if (typeof out[key] === 'number') {
      out[key] = String(out[key]);
    }
  }
  for (const key of ITEMCODE_PAYLOAD_NUMERIC_ID_KEYS) {
    if (out[key] !== undefined) {
      out[key] = toNumericId(out[key]);
    }
  }
  if (Array.isArray(out.expertExtIds)) {
    out.expertExtIds = out.expertExtIds.map(toNumericId);
  }
  // org.projection 成员嵌套的外部数字 id 同样归一化（容忍字符串数字形态）
  const ORG_MEMBER_NUMERIC_KEYS = [
    'personExtId',
    'expertExtIds',
    'guideExtIds',
    'staffExtIds',
    'baseUserIds',
    'storeExternalIds',
    'dealerExternalIds',
  ] as const;
  if (Array.isArray(out.members)) {
    out.members = out.members.map((raw) => {
      if (typeof raw !== 'object' || raw === null) return raw;
      const member = { ...(raw as Record<string, unknown>) };
      for (const key of ORG_MEMBER_NUMERIC_KEYS) {
        if (Array.isArray(member[key])) {
          member[key] = (member[key] as unknown[]).map(toNumericId);
        } else if (member[key] !== undefined) {
          member[key] = toNumericId(member[key]);
        }
      }
      return member;
    });
  }
  return out;
}

/**
 * 验签后的请求体（looseObject：容忍 mono 后续补字段，不因未声明字段拒绝）。
 * M3-P0：信封只管 eventId/type/occurredAt；载荷内容校验全部交给收件箱的目录
 * payloadSchema——坏载荷要先进商城死信落库（带 processError 写明实收值）再回 400，
 * 若在信封层就 400，商城侧不留痕（mono 只见裸 400）。
 */
export const ItemcodeInboundEventSchema = z.looseObject({
  eventId: z.string().min(1).max(191),
  type: z.string().min(1).max(120),
  occurredAt: z.string().optional(),
  payload: z.unknown().optional().default({}),
});
export type ItemcodeInboundEvent = z.infer<typeof ItemcodeInboundEventSchema>;

// ─── 员工端 REST 入参（zod；controller 统一 parseOrBadRequest）──────────────
export const STAFF_TASK_STATUSES = ['PENDING', 'DONE', 'DISMISSED', 'EXPIRED', 'CLOSED'] as const;
export const StaffTaskStatusSchema = z.enum(STAFF_TASK_STATUSES);
export type StaffTaskStatus = (typeof STAFF_TASK_STATUSES)[number];

export const StaffTaskListQuerySchema = z
  .object({
    status: StaffTaskStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export type StaffTaskListQuery = z.infer<typeof StaffTaskListQuerySchema>;

export const StaffCompleteTaskSchema = z
  .object({
    outcome: StaffTaskOutcomeSchema,
    note: z.string().max(500).optional(),
  })
  .strict();
export type StaffCompleteTaskInput = z.infer<typeof StaffCompleteTaskSchema>;

export const StaffRescheduleTaskSchema = z
  .object({
    triggerAt: z.coerce.date(),
    reason: z.string().max(200).optional(),
  })
  .strict();
export type StaffRescheduleTaskInput = z.infer<typeof StaffRescheduleTaskSchema>;

export const StaffUrgeTaskSchema = z
  .object({
    note: z.string().max(200).optional(),
  })
  .strict();
export type StaffUrgeTaskInput = z.infer<typeof StaffUrgeTaskSchema>;

export const StaffCreateTaskSchema = z
  .object({
    title: z.string().min(1, '任务标题不能为空').max(120),
    taskType: StaffTaskTypeSchema.default('STAFF_FOLLOW_UP'),
    subjectType: StaffTaskSubjectTypeSchema.default('OTHER'),
    subjectRef: z.string().max(191).optional(),
    note: z.string().max(500).optional(),
    triggerAt: z.coerce.date().optional(),
    priority: z.number().int().min(0).max(100).default(0),
    // 指派：店长/经销商可指定；缺省按会话范围落本店
    staffAccountId: z.string().max(191).optional(),
    beauticianExternalId: z.number().int().optional(),
    storeId: z.string().max(191).optional(),
    dealerExternalId: z.number().int().optional(),
    userId: z.string().max(191).optional(),
    actionKey: z.string().max(64).optional(),
  })
  .strict();
export type StaffCreateTaskInput = z.infer<typeof StaffCreateTaskSchema>;

/** 员工积分明细分页（D5-A GET /api/staff/points/ledger；本人并集，服务端收口） */
export const StaffPointsLedgerQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type StaffPointsLedgerQuery = z.infer<typeof StaffPointsLedgerQuerySchema>;

/**
 * 员工钱包兑换入参（D5-B POST /api/staff/points/redeem）。
 * 员工无收货地址簿（Address 挂 userId），每次下单随单提交收货信息，
 * 落 orders.addressSnapshot 快照（与顾客单同列）。
 */
export const StaffRedeemAddressSchema = z
  .object({
    receiver: z.string().min(1, '收货人不能为空').max(64),
    phone: z.string().regex(/^1\d{10}$/, '手机号格式不正确'),
    province: z.string().min(1, '省份不能为空').max(64),
    city: z.string().min(1, '城市不能为空').max(64),
    district: z.string().max(64).default(''),
    detail: z.string().min(1, '详细地址不能为空').max(255),
  })
  .strict();
export type StaffRedeemAddress = z.infer<typeof StaffRedeemAddressSchema>;

export const StaffRedeemSchema = z
  .object({
    giftId: z.string().min(1, '礼品ID不能为空'),
    address: StaffRedeemAddressSchema,
  })
  .strict();
export type StaffRedeemInput = z.infer<typeof StaffRedeemSchema>;

// ─── 角色 × 任务矩阵（M5-T：手动建任务的角色白名单与可指派范围）──────────────
//
// 照 STAFF_TASK_RULE_DEFS 先例：矩阵是代码常量（本文件），服务端在 POST /tasks
// 与 agent create_tasks 工具强制执行。现有 10 类强类型任务均由事件规则生成，
// 不开放手动建；后续放开按角色逐类审批时只改这里的常量。

/** 员工会话 tier（票 scope / StaffIdentity.scope 的枚举收敛） */
export const STAFF_SCOPES = ['HQ', 'DEALER', 'STORE', 'SELF'] as const;
export const StaffScopeSchema = z.enum(STAFF_SCOPES);
export type StaffScope = (typeof STAFF_SCOPES)[number];

/** 可指派范围语义：NONE=不可指派；OWN_STORE=本店；DEALER_SUBTREE=本级+dealerPath 下级；ANY=任意 */
export const STAFF_ASSIGNABLE_SCOPES = ['NONE', 'OWN_STORE', 'DEALER_SUBTREE', 'ANY'] as const;
export const StaffAssignableScopeSchema = z.enum(STAFF_ASSIGNABLE_SCOPES);
export type StaffAssignableScope = (typeof STAFF_ASSIGNABLE_SCOPES)[number];

export const StaffRoleTaskRuleSchema = z.object({
  /** 可手动创建的任务类型白名单（空 = 不可建，POST /tasks 一律 403） */
  creatableTaskTypes: z.array(StaffTaskTypeSchema),
  /** 可指派目标范围语义（服务端按会话解析，客户端传参只做合法性与辖区校验） */
  assignableScope: StaffAssignableScopeSchema,
});
export type StaffRoleTaskRule = z.infer<typeof StaffRoleTaskRuleSchema>;

/**
 * 角色 × 任务矩阵（2026-12-08 拍板：SELF 维持一刀切禁止建任务，含 agent 链路）：
 * - SELF（美容师）：不可建（空白名单 → 403）；agent create_tasks 工具服务端拒绝；
 * - STORE / DEALER / HQ：可建 STAFF_FOLLOW_UP（内容任务由发布回填自动生成，不开放手建）；
 * - 可指派范围：STORE=本店员工；DEALER=本级+下级辖区；HQ=任意。
 */
export const STAFF_ROLE_TASK_MATRIX: Record<StaffScope, StaffRoleTaskRule> = {
  SELF: { creatableTaskTypes: [], assignableScope: 'NONE' },
  STORE: { creatableTaskTypes: ['STAFF_FOLLOW_UP'], assignableScope: 'OWN_STORE' },
  DEALER: { creatableTaskTypes: ['STAFF_FOLLOW_UP'], assignableScope: 'DEALER_SUBTREE' },
  HQ: { creatableTaskTypes: ['STAFF_FOLLOW_UP'], assignableScope: 'ANY' },
};

// ─── GET /api/staff/stats 响应契约（M5-T：staffapp 任务页汇总卡 + 我的页统计卡）──
// 形态对齐 staffapp mock SUMMARY 契约（rows 字段名以本契约为准：mock 里的 od → done）。

export const StaffStatsRowSchema = z.object({
  name: z.string(),
  sub: z.string(),
  /** 待处理（PENDING）数 */
  todo: z.number().int().nonnegative(),
  /** 已完成（DONE）数 */
  done: z.number().int().nonnegative(),
  /** 完成率（done/(todo+done)*100，保留 1 位小数；分母 0 → 0） */
  pct: z.number(),
});
export type StaffStatsRow = z.infer<typeof StaffStatsRowSchema>;

export const StaffStatsSummarySchema = z.object({
  /** self = 个人型（done/total/foot）；people = 名单型（rows）。STORE 两段都有 */
  type: z.enum(['self', 'people']),
  title: z.string(),
  /** 个人型：已完成数（status=DONE） */
  done: z.number().int().nonnegative().optional(),
  /** 个人型：工作量池（PENDING+DONE） */
  total: z.number().int().nonnegative().optional(),
  /** 个人型：脚注文案（如「复购 3 单」） */
  foot: z.string().optional(),
  /** 名单型：STORE=按员工汇总（本店）；DEALER/HQ=按门店/辖区聚合 */
  rows: z.array(StaffStatsRowSchema).optional(),
});
export type StaffStatsSummary = z.infer<typeof StaffStatsSummarySchema>;

export const StaffMonthlyStatsSchema = z.object({
  /** 今日到期（triggerAt 在今天自然日）且未完成（PENDING） */
  todayTasks: z.number().int().nonnegative(),
  /** 本月完成（doneAt 在本月自然月） */
  completedTasks: z.number().int().nonnegative(),
  /** 当前待处理（status=PENDING，全部时间） */
  pendingTasks: z.number().int().nonnegative(),
  /** 本月累计（createdAt 在本月自然月） */
  monthlyTasks: z.number().int().nonnegative(),
});
export type StaffMonthlyStats = z.infer<typeof StaffMonthlyStatsSchema>;

export const StaffStatsResponseSchema = z.object({
  summary: StaffStatsSummarySchema,
  monthly: StaffMonthlyStatsSchema,
});
export type StaffStatsResponse = z.infer<typeof StaffStatsResponseSchema>;

// ─── 员工端任务视图（GET /api/staff/tasks 列表行；时间已转 ISO 字符串）───
export interface StaffTaskView {
  id: string;
  title: string | null;
  taskType: string;
  /** 任务类型中文标签（COPILOT_TASK_TYPE_META 同源；未知值回落原值） */
  taskTypeLabel: string;
  status: string;
  sourceType: string | null;
  sourceId: string | null;
  subjectType: string;
  subjectRef: string | null;
  priority: number;
  triggerAt: string;
  doneAt: string | null;
  outcome: string | null;
  actionKey: string | null;
  actionParams: unknown;
  payload: unknown;
  staffAccountId: string | null;
  beauticianExternalId: number | null;
  dealerExternalId: number | null;
  storeId: string | null;
  userId: string | null;
  contactId: string | null;
}

/** 任务分类（员工端任务详情页形态的唯一事实源）：决定详情页展示要点/明细/话术/结果选项 */
export const STAFF_TASK_CATEGORIES = ['CUSTOMER', 'GOODS', 'PERFORMANCE', 'GENERIC'] as const;
export const StaffTaskCategorySchema = z.enum(STAFF_TASK_CATEGORIES);
export type StaffTaskCategory = (typeof STAFF_TASK_CATEGORIES)[number];

/** 顾客类任务类型（按类型直接归 CUSTOMER，无需 userId/subjectType） */
const CUSTOMER_TASK_TYPE_SET: ReadonlySet<string> = new Set([
  'RECEPTION_PREP',
  'AFTERSALE_VISIT',
  'NEW_CUSTOMER_VISIT',
  'REPURCHASE_REMIND',
  'PERFORMANCE_VISIT',
  'SKIN_TEST_VISIT',
  'SHIPMENT_FOLLOWUP',
  'RETURN_VISIT',
  'REPURCHASE',
  'FOLLOW_UP',
]);

/** 货物/单据类任务类型（非顾客单据明细，展示 rows） */
const GOODS_TASK_TYPE_SET: ReadonlySet<string> = new Set([
  'RECEIVE_PENDING',
  'RECEIVE_AUTO_SOON',
  'RECEIPT_ABNORMAL',
  'RETURN_ESCALATION',
  'STOCK_WARNING',
  'STOCK_MIXED_CHECK',
]);

/**
 * 任务分类纯函数（后端唯一事实源；shared 导出供 api / staffapp 共用）：
 * 1. PERFORMANCE_DEADLINE → PERFORMANCE；
 * 2. 顾客类 taskType，或任何 userId 非空且 subjectType ∈ {USER, CONTACT} 的任务 → CUSTOMER
 *    （含手建 STAFF_FOLLOW_UP 挂顾客；ESCALATION 不在顾客类型集合内，默认 GENERIC）；
 * 3. 货/单据类 taskType → GOODS；
 * 4. 其余（STAFF_FOLLOW_UP 无 userId、未知类型等）→ GENERIC。
 */
export function resolveStaffTaskCategory(task: {
  taskType: string;
  userId?: string | null;
  subjectType?: string | null;
}): StaffTaskCategory {
  if (task.taskType === 'PERFORMANCE_DEADLINE') return 'PERFORMANCE';
  if (CUSTOMER_TASK_TYPE_SET.has(task.taskType)) return 'CUSTOMER';
  if (task.userId && (task.subjectType === 'USER' || task.subjectType === 'CONTACT')) {
    return 'CUSTOMER';
  }
  if (GOODS_TASK_TYPE_SET.has(task.taskType)) return 'GOODS';
  return 'GENERIC';
}

/** 结果选项（value 提交、label 展示；按任务分类下发） */
export const StaffTaskResultOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
});
export type StaffTaskResultOption = z.infer<typeof StaffTaskResultOptionSchema>;

export const STAFF_CUSTOMER_TASK_RESULT_OPTIONS: readonly StaffTaskResultOption[] =
  STAFF_CUSTOMER_TASK_OUTCOMES.map((value) => ({
    value,
    label: STAFF_TASK_OUTCOME_LABELS[value],
  }));

export const STAFF_GENERIC_TASK_RESULT_OPTIONS: readonly StaffTaskResultOption[] =
  STAFF_GENERIC_TASK_OUTCOMES.map((value) => ({
    value,
    label: STAFF_TASK_OUTCOME_LABELS[value],
  }));

/** 分类 → resultOptions（CUSTOMER 四值；其余三值） */
export function staffTaskResultOptions(category: StaffTaskCategory): StaffTaskResultOption[] {
  const source =
    category === 'CUSTOMER'
      ? STAFF_CUSTOMER_TASK_RESULT_OPTIONS
      : STAFF_GENERIC_TASK_RESULT_OPTIONS;
  return source.map((o) => ({ ...o }));
}

/** 详情页单据/事务明细行（键值中文标签） */
export const StaffTaskDetailRowSchema = z.object({
  label: z.string(),
  value: z.string(),
});
export type StaffTaskDetailRow = z.infer<typeof StaffTaskDetailRowSchema>;

/** 详情页可执行动作（后端按状态/身份/分类统一裁定，staffapp 只按布尔渲染） */
export const StaffTaskAllowedActionsSchema = z.object({
  complete: z.boolean(),
  reschedule: z.boolean(),
  urge: z.boolean(),
  script: z.boolean(),
  dial: z.boolean(),
  chat: z.boolean(),
});
export type StaffTaskAllowedActions = z.infer<typeof StaffTaskAllowedActionsSchema>;

/** 任务详情（GET /api/staff/tasks/:id） */
export interface StaffTaskDetail extends StaffTaskView {
  /** 任务关联顾客（userId）对应 Contact.externalUserId；无顾客 / 无 Contact / 未绑定 → "" */
  externalUserId: string;
  /** 任务分类（resolveStaffTaskCategory 同源） */
  category: StaffTaskCategory;
  /** 非顾客类任务的单据/事务明细；CUSTOMER 固定 [] */
  rows: StaffTaskDetailRow[];
  /** 顾客要点（仅 CUSTOMER，≤5 条；已清洗 wx_ 占位、不含完整手机号）；其余固定 [] */
  points: string[];
  /** 脱敏展示称呼（sanitizeCustomerName 同口径），无则 null */
  customerName: string | null;
  /** 仅 CUSTOMER 且有手机号时的打码手机号（maskPhone 同口径），否则 null */
  phoneMasked: string | null;
  allowedActions: StaffTaskAllowedActions;
  resultOptions: StaffTaskResultOption[];
}

/** POST /api/staff/tasks/:id/script 入参（空对象或 { shift?: boolean }） */
export const StaffScriptTaskSchema = z
  .object({
    shift: z.boolean().optional(),
  })
  .strict();
export type StaffScriptTaskInput = z.infer<typeof StaffScriptTaskSchema>;

/** 话术版本键（落 payload.suggestActive） */
export type StaffTaskScriptVersion = 'main' | 'alt';

/** POST /api/staff/tasks/:id/script 响应：
 * script = 主版话术（payload.suggestText），alt = 备版话术（payload.suggestAlt），
 * active = 当前激活版本（前端展示 active === 'alt' ? alt : script）。 */
export interface StaffTaskScriptResponse {
  script: string;
  alt: string;
  active: StaffTaskScriptVersion;
  cached: boolean;
  degraded: boolean;
}
