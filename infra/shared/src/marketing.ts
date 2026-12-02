import { z } from 'zod';
import { EVENT_CATALOG } from './event-catalog.js';

// ============================================
// 营销策略引擎（F13）—— 时机=事件埋点、工具=积分/兑换卡、决策=RULE|AI
//
// 分级自动化红线（vision 红线框架内）：
// - GRANT_POINTS / GRANT_COUPON 全自动静默入账（站内权益到账，非客户触达：
//   积分入流水、兑换卡入「我的兑换卡」，用户进小程序即见，不外发任何消息）
// - SUGGEST_COUPON 只产建议（MarketingRun SUGGESTED 行），销售在侧边栏一键确认，
//   实际发券永远走 SidebarCouponService.issue + 企微客户端人工确认（触达红线不动）
//
// action/subjectType 判别联合：subjectType 绑定 action（GRANT_* 属小程序 User、
// SUGGEST_COUPON 属企微 Contact），
// 写入口拦截替代 DB 层校验（String 列 + zod 收敛，Event.type / StyleTrainingBatch.status 先例，
// 策略形态高速迭代避免枚举 migration——显式偏离 database CLAUDE.md 枚举规范）。
// ============================================

/** 营销动作（白名单封闭集：唯一保留的人工环节是 SUGGEST_COUPON 销售确认） */
export const MarketingActionSchema = z.enum(['GRANT_POINTS', 'GRANT_COUPON', 'SUGGEST_COUPON']);
export type MarketingAction = z.infer<typeof MarketingActionSchema>;

export const MarketingDecisionModeSchema = z.enum(['RULE', 'AI']);
export type MarketingDecisionMode = z.infer<typeof MarketingDecisionModeSchema>;

export const MarketingSubjectTypeSchema = z.enum(['USER', 'CONTACT']);
export type MarketingSubjectType = z.infer<typeof MarketingSubjectTypeSchema>;

export const MarketingStrategyStatusSchema = z.enum(['ENABLED', 'DISABLED', 'ARCHIVED']);
export type MarketingStrategyStatus = z.infer<typeof MarketingStrategyStatusSchema>;

/**
 * 运行状态机：
 * PENDING → EXECUTED（积分已入账）| SUGGESTED（券建议已生成）| SKIPPED（决策层说不/频控/fail-closed）| FAILED（执行异常）
 * SUGGESTED → CONFIRMED（销售已发券）| DISMISSED（销售忽略）| EXPIRED（超时未处理）
 */
export const MarketingRunStatusSchema = z.enum([
  'PENDING',
  'EXECUTED',
  'SUGGESTED',
  'CONFIRMED',
  'DISMISSED',
  'EXPIRED',
  'SKIPPED',
  'FAILED',
]);
export type MarketingRunStatus = z.infer<typeof MarketingRunStatusSchema>;

/** 展示元数据（admin 列表/表单、侧边栏建议行共用；键宽松：DB JSON 可能含旧值） */
export const MARKETING_ACTION_META: Record<string, { label: string }> = {
  GRANT_POINTS: { label: '送积分' },
  GRANT_COUPON: { label: '送兑换卡' },
  SUGGEST_COUPON: { label: '建议发兑换卡' },
};

export const MARKETING_DECISION_MODE_META: Record<string, { label: string }> = {
  RULE: { label: '规则' },
  AI: { label: 'AI 决策' },
};

export const MARKETING_RUN_STATUS_META: Record<string, { label: string }> = {
  PENDING: { label: '待决策' },
  EXECUTED: { label: '已入账' },
  SUGGESTED: { label: '待销售确认' },
  CONFIRMED: { label: '已发券' },
  DISMISSED: { label: '已忽略' },
  EXPIRED: { label: '已过期' },
  SKIPPED: { label: '已跳过' },
  FAILED: { label: '执行失败' },
};

/** 频控：单主体在窗口天数内最多发放次数（唯一防线：friend_added 的 dedupeKey 按日桶，次日重加会再触发事件）。
 * 表单空提交会带 {perUserCount: undefined}——preprocess 归一为 undefined（整体缺省）。 */
export const MarketingFrequencyCapSchema = z.object({
  perUserCount: z.number().int().min(1).max(100),
  perUserWindowDays: z.number().int().min(1).max(365),
});
export type MarketingFrequencyCap = z.infer<typeof MarketingFrequencyCapSchema>;

const frequencyCapInput = z.preprocess((v) => {
  if (
    v &&
    typeof v === 'object' &&
    (v as Record<string, unknown>).perUserCount == null &&
    (v as Record<string, unknown>).perUserWindowDays == null
  ) {
    return undefined;
  }
  return v;
}, MarketingFrequencyCapSchema.optional());

/** RULE 模式参数（M1 仅 ALWAYS=命中即执行；后续条件形态在此扩展） */
export const MarketingRuleParamsSchema = z.object({
  mode: z.literal('ALWAYS').default('ALWAYS'),
});
export type MarketingRuleParams = z.infer<typeof MarketingRuleParamsSchema>;

/** 策略公共字段（action 分支共享） */
const strategyFields = {
  name: z.string().min(1, '名称不能为空').max(100),
  description: z.string().max(2000).optional(),
  /** 须在 EVENT_CATALOG 登记（superRefine 校验） */
  triggerEventType: z.string().min(1),
  decisionMode: MarketingDecisionModeSchema.default('RULE'),
  /** RULE 模式参数（缺省 = ALWAYS） */
  ruleParams: MarketingRuleParamsSchema.optional(),
  /** AI 模式补充判断指令（叠加 marketing_decision 场景系统协议） */
  aiPrompt: z.string().max(4000).optional(),
  frequencyCap: frequencyCapInput,
  /** AI 是否可在候选 ACTIVE 模板内改选（M3 消费；false = 只按配置模板出建议） */
  aiAllowTemplateSwitch: z.boolean().optional().default(false),
};

/** 创建入参：action 判别联合，参数形状绑定 action（创建后 action 不可改）。
 * subjectType 可省略（按 action 推导：GRANT_POINTS→USER / SUGGEST_COUPON→CONTACT，表单不传）；
 * 显式传入时必须匹配 action（superRefine 拒绝交叉）。 */
export const CreateMarketingStrategySchema = z
  .discriminatedUnion('action', [
    z.object({
      action: z.literal('GRANT_POINTS'),
      ...strategyFields,
      subjectType: z.literal('USER').optional(),
      grantPointsAmount: z.number().int().positive().max(1_000_000),
      status: MarketingStrategyStatusSchema.optional(),
    }),
    z.object({
      action: z.literal('GRANT_COUPON'),
      ...strategyFields,
      subjectType: z.literal('USER').optional(),
      couponTemplateId: z.string().min(1, '必须选择兑换卡模板'),
      status: MarketingStrategyStatusSchema.optional(),
    }),
    z.object({
      action: z.literal('SUGGEST_COUPON'),
      ...strategyFields,
      subjectType: z.literal('CONTACT').optional(),
      couponTemplateId: z.string().min(1, '必须选择兑换卡模板'),
      /** 全局默认欢迎福利：无活码归因的加好友随欢迎语自动发券（同刻仅一条，写入互斥翻转） */
      isWelcomeDefault: z.boolean().optional(),
      status: MarketingStrategyStatusSchema.optional(),
    }),
  ])
  .transform((val) => {
    if (val.subjectType === undefined) {
      return {
        ...val,
        subjectType: val.action === 'SUGGEST_COUPON' ? ('CONTACT' as const) : ('USER' as const),
      };
    }
    return val;
  })
  .superRefine((val, ctx) => {
    const expected = val.action === 'SUGGEST_COUPON' ? 'CONTACT' : 'USER';
    if (val.subjectType !== expected) {
      ctx.addIssue({
        code: 'custom',
        path: ['subjectType'],
        message: `action=${val.action} 的发放对象必须是 ${expected}（自动发放属小程序用户、建议发卡属企微客户，不可交叉）`,
      });
    }
    if (!EVENT_CATALOG[val.triggerEventType]) {
      ctx.addIssue({
        code: 'custom',
        path: ['triggerEventType'],
        message: `未知事件类型：${val.triggerEventType}（须在 EVENT_CATALOG 登记）`,
      });
    }
  });

/** parse 后的入参形状（subjectType 已收敛为必填字面量） */
export type CreateMarketingStrategyInput = z.infer<typeof CreateMarketingStrategySchema>;

/**
 * 更新入参：action/subjectType 不可改（params 形状绑定）；
 * router 读行内 action 后将 DB 行与 update 合并、按 CreateMarketingStrategySchema 复核（AgentTrigger 同惯例）。
 */
export const UpdateMarketingStrategySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(2000).optional().nullable(),
  triggerEventType: z.string().min(1).optional(),
  decisionMode: MarketingDecisionModeSchema.optional(),
  grantPointsAmount: z.number().int().positive().max(1_000_000).optional(),
  couponTemplateId: z.string().min(1).optional(),
  isWelcomeDefault: z.boolean().optional(),
  ruleParams: MarketingRuleParamsSchema.optional(),
  aiPrompt: z.string().max(4000).optional().nullable(),
  frequencyCap: frequencyCapInput.nullable(),
  aiAllowTemplateSwitch: z.boolean().optional(),
  status: MarketingStrategyStatusSchema.optional(),
});
export type UpdateMarketingStrategyInput = z.infer<typeof UpdateMarketingStrategySchema>;

/**
 * 决策产出（RULE 与 AI 共用快照，落 MarketingRun.decision）：
 * AI 输出经此 schema 校验-修复循环；fail-closed 一律 shouldGrant=false + skipReason。
 */
export const MarketingDecisionOutputSchema = z.object({
  shouldGrant: z.boolean(),
  /** 决策理由（侧边栏建议行 why 文案 / 审计可读） */
  reason: z.string().min(1).max(500),
  couponTemplateId: z.string().optional(),
  /** 配套话术（M3：销售发卡时可直接引用） */
  suggestedMessage: z.string().max(300).optional(),
  /** 不发放原因（shouldGrant=false 时必带；fail-closed 落点） */
  skipReason: z.string().max(200).optional(),
  warnings: z.array(z.string().max(200)).max(5).catch([]),
});
export type MarketingDecisionOutput = z.infer<typeof MarketingDecisionOutputSchema>;
