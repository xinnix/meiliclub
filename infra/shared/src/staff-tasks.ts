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
  'AFTERSALE_VISIT', // 售后回访（到店核销）
  'RECEIVE_PENDING', // 待收货（流转单发出）
  'RECEIVE_AUTO_SOON', // 即将自动收货
  'RECEIPT_ABNORMAL', // 异常单待处理
  'RETURN_VISIT', // 退货回访
  'RETURN_ESCALATION', // 退回上级（质量问题）
  'STOCK_WARNING', // 库存预警
  'STOCK_MIXED_CHECK', // 窜货核查
  'STAFF_FOLLOW_UP', // 员工端手建/通用跟进
] as const;
export const StaffTaskTypeSchema = z.enum(STAFF_TASK_TYPES);
export type StaffTaskType = (typeof STAFF_TASK_TYPES)[number];

/** 任务来源类型（schema.prisma CopilotTaskSourceType 的员工端子集） */
export const STAFF_TASK_SOURCE_TYPES = ['ITEMCODE_EVENT', 'MALL_EVENT', 'STAFF_MANUAL'] as const;
export const StaffTaskSourceTypeSchema = z.enum(STAFF_TASK_SOURCE_TYPES);
export type StaffTaskSourceType = (typeof STAFF_TASK_SOURCE_TYPES)[number];

/** 结果登记：未接通 / 已联系 / 有意向 / 已复购 */
export const STAFF_TASK_OUTCOMES = [
  'NOT_REACHED',
  'CONTACTED',
  'INTERESTED',
  'REPURCHASED',
] as const;
export const StaffTaskOutcomeSchema = z.enum(STAFF_TASK_OUTCOMES);
export type StaffTaskOutcome = (typeof STAFF_TASK_OUTCOMES)[number];
export const STAFF_TASK_OUTCOME_LABELS: Record<StaffTaskOutcome, string> = {
  NOT_REACHED: '未接通',
  CONTACTED: '已联系',
  INTERESTED: '有意向',
  REPURCHASED: '已复购',
};

/** 派给谁（登记表的 assignTo） */
export const STAFF_TASK_ASSIGN_TOS = ['STORE', 'EXPERT', 'DEALER', 'HQ'] as const;
export const StaffTaskAssignToSchema = z.enum(STAFF_TASK_ASSIGN_TOS);
export type StaffTaskAssignTo = (typeof STAFF_TASK_ASSIGN_TOS)[number];

/** 规则动作：逻辑在代码，登记表只标 CREATE/CLOSE */
export const STAFF_TASK_RULE_ACTIONS = ['CREATE', 'CLOSE'] as const;
export const StaffTaskRuleActionSchema = z.enum(STAFF_TASK_RULE_ACTIONS);
export type StaffTaskRuleAction = (typeof STAFF_TASK_RULE_ACTIONS)[number];

// ─── 一物一码入站货事件类型（推进计划 §六.9）───────────────────────────────
//
// 以 open-mall-contract.ts 的 OUTBOX_EVENT_TYPES 为唯一名字（无 itemcode. 前缀，共八条）；
// mono D3 只发这八个本名，商城规则键与收件箱都直接用它，不设别名。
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
] as const;
export const ItemcodeEventTypeSchema = z.enum(ITEMCODE_EVENT_TYPES);
export type ItemcodeEventType = (typeof ITEMCODE_EVENT_TYPES)[number];

/** 商城本地事件（已存在，D1 立即生效的两条规则） */
export const STAFF_LOCAL_RULE_EVENTS = [
  'coupon.store_visit_claimed',
  'order.store_visit_fulfilled',
] as const;
export type StaffLocalRuleEvent = (typeof STAFF_LOCAL_RULE_EVENTS)[number];

/** 事件白名单键：本地 + 货事件本名（都登记进 EVENT_CATALOG） */
export const STAFF_TASK_EVENT_TYPES = [
  ...STAFF_LOCAL_RULE_EVENTS,
  ...ITEMCODE_EVENT_TYPES,
] as const;
export const StaffTaskEventTypeSchema = z.enum(STAFF_TASK_EVENT_TYPES);
export type StaffTaskEventType = (typeof STAFF_TASK_EVENT_TYPES)[number];

/** 规则登记表 eventType（本地 + 货事件本名） */
export const STAFF_TASK_RULE_EVENT_TYPES = [
  ...STAFF_LOCAL_RULE_EVENTS,
  ...ITEMCODE_EVENT_TYPES,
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
    closeMatchKey: 'transferNo',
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
    closeMatchKey: 'transferNo',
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
    titleTemplate: '收货异常 {{exceptionNo}} 待处理（{{transferNo}}）',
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
    titleTemplate: '收货异常 {{exceptionNo}} 已处理',
    closeMatchKey: 'exceptionNo',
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
    description: '同一经销商同一产品只留一条；窜货（MIXED_SELL）改派总部',
  },
];

// ─── 入站事件契约（POST /api/open/itemcode/events）─────────────────────────
/** 载荷宽松解析：mono 侧字段以本字典声明的公共键为准，其余原样保留 */
export const ItemcodeEventPayloadSchema = z.looseObject({
  transferNo: z.string().optional(),
  transferId: z.string().optional(),
  exceptionNo: z.string().optional(),
  exceptionId: z.string().optional(),
  returnNo: z.string().optional(),
  returnId: z.string().optional(),
  warningNo: z.string().optional(),
  warningId: z.string().optional(),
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
});
export type ItemcodeEventPayload = z.infer<typeof ItemcodeEventPayloadSchema>;

/** 验签后的请求体（looseObject：容忍 mono 后续补字段，不因未声明字段拒绝） */
export const ItemcodeInboundEventSchema = z.looseObject({
  eventId: z.string().min(1).max(191),
  type: z.string().min(1).max(120),
  occurredAt: z.string().optional(),
  payload: ItemcodeEventPayloadSchema.optional().default({}),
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
