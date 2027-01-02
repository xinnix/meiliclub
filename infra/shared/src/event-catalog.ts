import { z } from 'zod';
import { ITEMCODE_EVENT_TYPES, ItemcodeEventPayloadSchema } from './staff-tasks.js';
import { ORG_PROJECTION_EVENT_TYPE, OrgProjectionPayloadSchema } from './org-projection.js';

// ============================================
// 统一事件流目录（Event Catalog）—— 前后端共享的事件类型 SSOT
//
// vision §4.3 / backlog V2 #1：收敛 ConversationMessage / LandingPageView / Order 状态 /
// SendEvent 四源为统一事件模型。数据库 events 表的 type/category/source 是 String（非枚举），
// 校验由本目录的 zod schema 承担，避免每加一个行业事件类型就一次 migration（vision §25）。
//
// 约束：payload 只存引用（messageId/orderId）+ 小快照，不存全文；文本快照截断 120 字。
// ============================================

/** 通用事件类别（system-spec §2.1 六类 + touch 触达类 + referral 裂变类） */
export const EVENT_CATEGORIES = [
  'identity',
  'behavior',
  'trade',
  'conversation',
  'lifecycle',
  'risk',
  'touch',
  'referral',
] as const;
export type EventCategory = (typeof EVENT_CATEGORIES)[number];

/** 事件来源端 */
export const EVENT_SOURCES = [
  'kf',
  'wecom',
  'miniapp',
  'mall',
  'copilot',
  'landing',
  'system',
  'itemcode', // 一物一码入站事件（D1 收件箱发布到统一事件流；见 staff-tasks.ts）
] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];

export interface EventTypeDef {
  /** 点分式类型，如 trade.order_paid */
  type: string;
  category: EventCategory;
  /** 默认来源（emit 时可省略，按目录回填） */
  source: EventSource;
  description: string;
  /** payload 形状校验（emit 写入口拦截） */
  payloadSchema: z.ZodTypeAny;
}

// ─── payload schemas ────────────────────────────────────────────────

const textPreview = z.string().max(120).optional();

const ConversationMessagePayload = z.object({
  messageId: z.string(),
  sessionId: z.string(),
  msgType: z.string(),
  textPreview,
  routeIntent: z.string().optional(),
  aiIntentLevel: z.string().optional(),
  origin: z.string().optional(),
});

const OrderRefPayload = z.object({
  orderId: z.string(),
  orderNo: z.string(),
  amountFen: z.number().int().nonnegative().optional(),
  reason: z.string().optional(),
  items: z
    .array(z.object({ productId: z.string(), qty: z.number().int().positive() }))
    .max(20)
    .optional(),
});

const TouchMessageSentPayload = z.object({
  sendEventId: z.string(),
  memberUserId: z.string(),
  msgType: z.string(),
  strategy: z.string().optional(),
  adopted: z.boolean().optional(),
});

const PageViewedPayload = z.object({
  path: z.string().max(255),
  /** 匿名浏览归属（未登录时前端 x-anon-id，登录后靠 userId 关联） */
  anonId: z.string().max(64).optional(),
  referrer: z.string().max(512).optional(),
  utmSource: z.string().max(128).optional(),
  utmMedium: z.string().max(128).optional(),
  utmCampaign: z.string().max(128).optional(),
});

const ProductViewedPayload = z.object({
  slug: z.string().min(1).max(128),
  /** 匿名浏览归属（未登录时前端 x-anon-id，登录后靠 userId 关联） */
  anonId: z.string().max(64).optional(),
});

/** 测肤完成（定制方案 §7.11 六个事件类型之一；主体=userId，供任务来源与侧边栏档案） */
const SkinTestCompletedPayload = z.object({
  reportId: z.string().min(1),
  source: z.enum(['SOFT', 'DEVICE']),
  skinType: z.string().min(1).max(20),
});

const MasterDataModePayloadView = z.object({
  source: z.enum(['LOCAL', 'MONO']),
  domains: z.record(z.string(), z.enum(['LOCAL', 'MONO'])),
});

const MasterDataModeChangedPayload = z.object({
  operatorId: z.string().nullable().optional(),
  operatorEmail: z.string().nullable().optional(),
  at: z.string(),
  target: z.enum(['LOCAL', 'MONO']),
  previous: MasterDataModePayloadView,
  next: MasterDataModePayloadView,
  previewSummary: z
    .object({
      auto: z.number().int().nonnegative(),
      localOnly: z.number().int().nonnegative(),
      conflicts: z.number().int().nonnegative(),
    })
    .optional(),
  forced: z.boolean().optional(),
  warnings: z.array(z.string()).optional(),
});

const ExternalOrderRedeemedPayload = z.object({
  parentOrderNo: z.string().min(1),
  platform: z.string(),
  pointsAwarded: z.number().int().nonnegative(),
  rows: z.array(z.object({ externalOrderId: z.string(), externalOrderNo: z.string() })).max(20),
});

const FriendAddedPayload = z.object({
  corpId: z.string(),
  liveCodeName: z.string().max(100).optional(),
  liveCodeState: z.string().max(100).optional(),
  hasWelcomeCode: z.boolean().optional(),
});

const FriendLostPayload = z.object({
  corpId: z.string(),
});

const AdvisorAssignedPayload = z.object({
  employeeId: z.string(),
  source: z.string().max(20),
  subjectType: z.string().max(10),
  reason: z.string().max(30).optional(),
  /** 决策快照（可解释性）：分配时的负载指标 */
  activeAssignments: z.number().int().optional(),
  newFriends30d: z.number().int().optional(),
});

const AdvisorRotatedPayload = z.object({
  fromEmployeeId: z.string(),
  toEmployeeId: z.string(),
  subjectType: z.string().max(10),
  /** 该主体窗口内第几次换人（从 1 起） */
  rotateIndex: z.number().int().optional(),
});

/** 渠道绑定·门店槽位写入（领券选店 / 换绑 / 后台指定；C1 先由换绑产生） */
const ChannelStoreBoundPayload = z.object({
  bindingId: z.string(),
  storeId: z.string(),
  storeStaffId: z.string().optional(),
  source: z.string().max(20),
  /** 换绑审计：被替换的旧 ACTIVE 绑定 id */
  previousBindingId: z.string().optional(),
});

/** 渠道绑定·美容师槽位写入（企微活码加好友「加谁绑谁」，后加覆盖前者） */
const ChannelBeauticianBoundPayload = z.object({
  bindingId: z.string(),
  storeStaffId: z.string(),
  /** 接手 StoreStaff 未配对 Employee 时缺省（原企微加好友路径恒有值） */
  employeeId: z.string().optional(),
  storeId: z.string().optional(),
  source: z.string().max(20),
  /** 覆盖审计：被覆盖的旧美容师（事件流即审计链） */
  previousStoreStaffId: z.string().optional(),
  /** G1：本次事件同时回填了门店槽位（美容师-only 行补店；true 时 storeId 即回填值） */
  backfilledStore: z.boolean().optional(),
  /** 跨店切换：新美容师所属门店与原绑定门店不同，本次同时切换门店槽位并计 1 次换绑 */
  storeSwitched: z.boolean().optional(),
  /** 跨店切换审计：被替换的原绑定门店（storeSwitched=true 时恒有值） */
  previousStoreId: z.string().optional(),
});

/** 渠道绑定·跨店加好友切换因换绑次数用完被跳过（绑定保持原门店 + 原美容师，仅审计） */
const ChannelBeauticianSwitchSkippedPayload = z.object({
  reason: z.enum(['REBIND_LIMIT_EXCEEDED']),
  contactId: z.string().optional(),
  externalUserId: z.string().optional(),
  previousStoreId: z.string().optional(),
  previousStoreStaffId: z.string().optional(),
  attemptedStoreId: z.string().optional(),
  attemptedStoreStaffId: z.string().optional(),
});

/** 美容师离职交接（管理端人工确认执行；审计记录操作人、离职/接手对象与各步计数） */
const BeauticianHandoverPayload = z.object({
  adminId: z.string(),
  storeStaffId: z.string().optional(),
  employeeId: z.string().optional(),
  targetStoreStaffId: z.string().optional(),
  targetEmployeeId: z.string().optional(),
  allowCrossStore: z.boolean().optional(),
  migrators: z.record(z.string(), z.unknown()).optional(),
  steps: z.array(z.record(z.string(), z.unknown())).optional(),
  failedCount: z.number().int().optional(),
});

/** 到店券领取（选店 + 0 元到店单建单成功；券码由订单号派生，不入事件） */
const StoreVisitClaimedPayload = z.object({
  couponId: z.string(),
  templateId: z.string(),
  storeId: z.string(),
  orderId: z.string(),
  orderNo: z.string(),
  /** 券/到店单到期时刻（ISO 字符串） */
  expireAt: z.string(),
  storeStaffId: z.string().optional(),
});

/** 到店券核销完成（订单 PAID → COMPLETED + 门店应结凭证落账） */
const StoreVisitFulfilledPayload = z.object({
  orderId: z.string(),
  orderNo: z.string(),
  couponId: z.string(),
  storeId: z.string(),
  storeStaffId: z.string().optional(),
  settlementId: z.string(),
  amountFen: z.number().int().nonnegative(),
  /** 核销员工的一物一码 staff id（会话身份快照） */
  fulfilledByStaffExtId: z.number().int().optional(),
  fulfilledAt: z.string(),
});

const UserRegisteredPayload = z.object({
  /** 注册渠道：EMAIL 邮箱注册 / WECHAT 微信首次登录建号 */
  channel: z.enum(['EMAIL', 'WECHAT']).optional(),
});

const CodeVerifiedPayload = z.object({
  /** 一物一码核销记录 id（code.claim 返回） */
  claimId: z.string(),
  /** 码链接路径末段（密文 base64url） */
  code: z.string(),
  /** 本次核销入账积分 */
  points: z.number().int(),
  /** 核销时的手机号（D14 领取门槛的钥匙字段） */
  phone: z.string().optional(),
});

const ReferralFriendBoundPayload = z.object({
  /** 归因关系 id（referral_relations） */
  referralId: z.string(),
  /** 推荐人 User.id */
  referrerId: z.string(),
  /** 归因入口：SHARE_PRODUCT | SHARE_MALL | SHARE_SKIN */
  boundSource: z.string().max(30).optional(),
});

const ReferralFirstOrderCompletedPayload = z.object({
  referralId: z.string(),
  /** 事件主体 = 推荐人（营销引擎按 event.userId 把奖励发给推荐人） */
  referrerId: z.string(),
  /** 被推荐人 */
  refereeId: z.string(),
  orderId: z.string(),
  orderNo: z.string(),
  amountFen: z.number().int().nonnegative(),
});

// ─── 目录本体 ───────────────────────────────────────────────────────

const defs: EventTypeDef[] = [
  {
    type: 'conversation.message_received',
    category: 'conversation',
    source: 'kf',
    description: '客户消息进入微信客服会话（KF 同步落库后打点）',
    payloadSchema: ConversationMessagePayload,
  },
  {
    type: 'conversation.message_sent',
    category: 'conversation',
    source: 'kf',
    description: '客服/AI 消息发出（KF 链路）',
    payloadSchema: ConversationMessagePayload,
  },
  {
    type: 'trade.order_created',
    category: 'trade',
    source: 'mall',
    description: '小程序商城订单创建',
    payloadSchema: OrderRefPayload,
  },
  {
    type: 'trade.order_paid',
    category: 'trade',
    source: 'mall',
    description: '订单支付成功（支付回调确认）',
    payloadSchema: OrderRefPayload,
  },
  {
    type: 'trade.order_completed',
    category: 'trade',
    source: 'mall',
    description:
      '订单完成（确认收货 / 到店核销 / 兑换单核销；dedupeKey=order-completed:<orderId> 幂等）',
    payloadSchema: OrderRefPayload,
  },
  {
    type: 'trade.order_cancelled',
    category: 'trade',
    source: 'mall',
    description: '订单取消/超时关闭（PENDING → CANCELLED，如积分换购超时关单）',
    payloadSchema: OrderRefPayload,
  },
  {
    type: 'trade.order_refunded',
    category: 'trade',
    source: 'mall',
    description: '订单退款',
    payloadSchema: OrderRefPayload,
  },
  {
    type: 'trade.external_order_redeemed',
    category: 'trade',
    source: 'mall',
    description: '公域订单（抖店）核销积分（行级抢占成功后打点）',
    payloadSchema: ExternalOrderRedeemedPayload,
  },
  {
    type: 'lifecycle.friend_added',
    category: 'lifecycle',
    source: 'wecom',
    description: '企微客户添加好友（活码归因 / 欢迎语入口）',
    payloadSchema: FriendAddedPayload,
  },
  {
    type: 'lifecycle.friend_lost',
    category: 'lifecycle',
    source: 'wecom',
    description: '企微客户删除好友（del_external_contact；Contact 清 externalUserId 并标记流失）',
    payloadSchema: FriendLostPayload,
  },
  {
    type: 'lifecycle.advisor_assigned',
    category: 'lifecycle',
    source: 'miniapp',
    description: '专属顾问分配（小程序顾问场景首次分配 / 重分配）',
    payloadSchema: AdvisorAssignedPayload,
  },
  {
    type: 'lifecycle.advisor_rotated',
    category: 'lifecycle',
    source: 'miniapp',
    description: '客户主动换专属顾问',
    payloadSchema: AdvisorRotatedPayload,
  },
  {
    type: 'channel.store_bound',
    category: 'lifecycle',
    source: 'miniapp',
    description:
      '渠道绑定·门店槽位写入（换绑/后台指定；顾客主动换店时旧绑定 REPLACED，审计链见 previousBindingId）',
    payloadSchema: ChannelStoreBoundPayload,
  },
  {
    type: 'channel.beautician_bound',
    category: 'lifecycle',
    source: 'wecom',
    description:
      '渠道绑定·美容师槽位写入（企微活码加好友「加谁绑谁」，后加覆盖前者；previousStoreStaffId 留覆盖审计）',
    payloadSchema: ChannelBeauticianBoundPayload,
  },
  {
    type: 'channel.beautician_switch_skipped',
    category: 'lifecycle',
    source: 'wecom',
    description:
      '渠道绑定·跨店加好友切换被跳过（换绑次数用完：绑定保持原门店与原美容师不变，审计原/尝试的门店与美容师）',
    payloadSchema: ChannelBeauticianSwitchSkippedPayload,
  },
  {
    type: 'channel.beautician_handover',
    category: 'lifecycle',
    source: 'system',
    description:
      '美容师离职交接（管理端人工确认执行：迁移渠道绑定/企微归属/顾问分配/员工待办并停用离职身份；审计记录各步计数）',
    payloadSchema: BeauticianHandoverPayload,
  },
  {
    type: 'coupon.store_visit_claimed',
    category: 'trade',
    source: 'mall',
    description:
      '到店券领取（选店 + 绑定 + 0 元到店单建单；dedupeKey=coupon-store-visit-claimed:<orderId> 幂等）',
    payloadSchema: StoreVisitClaimedPayload,
  },
  {
    type: 'order.store_visit_fulfilled',
    category: 'trade',
    source: 'mall',
    description:
      '到店券核销完成（员工扫码核销：订单 COMPLETED + 券 REDEEMED + 门店应结凭证；dedupeKey=order-store-visit-fulfilled:<orderId> 幂等）',
    payloadSchema: StoreVisitFulfilledPayload,
  },
  {
    type: 'identity.user_registered',
    category: 'identity',
    source: 'miniapp',
    description:
      '小程序用户注册（邮箱注册/微信首次登录建号；dedupeKey=user-registered:<userId> 幂等）',
    payloadSchema: UserRegisteredPayload,
  },
  {
    type: 'identity.code_verified',
    category: 'identity',
    source: 'miniapp',
    description:
      '扫码验真并领取积分（一物一码核销成功且商城积分入账后；dedupeKey=code-verified:<claimId> 幂等）',
    payloadSchema: CodeVerifiedPayload,
  },
  {
    type: 'touch.message_sent',
    category: 'touch',
    source: 'copilot',
    description: '侧边栏话术/卡片经人工确认后发出（SendEvent 流水双写）',
    payloadSchema: TouchMessageSentPayload,
  },
  {
    type: 'behavior.page_viewed',
    category: 'behavior',
    source: 'landing',
    description: '落地页浏览（LandingPageView 双写）',
    payloadSchema: PageViewedPayload,
  },
  {
    type: 'behavior.product_viewed',
    category: 'behavior',
    source: 'miniapp',
    description: '小程序商品详情浏览（服务台行为埋点）',
    payloadSchema: ProductViewedPayload,
  },
  {
    type: 'behavior.skin_test_completed',
    category: 'behavior',
    source: 'miniapp',
    description:
      '测肤完成（软测肤或仪器导入落库即发；主体=userId；事件不迁移不重放，档案以 skin_reports 为准）',
    payloadSchema: SkinTestCompletedPayload,
  },
  {
    type: 'referral.friend_bound',
    category: 'referral',
    source: 'miniapp',
    description:
      '推荐归因建立（被推荐人为新客且绑定推荐码成功；事件主体=被推荐人，新人礼入口；dedupeKey=referral-bound:<refereeId> 幂等）',
    payloadSchema: ReferralFriendBoundPayload,
  },
  {
    type: 'referral.first_order_completed',
    category: 'referral',
    source: 'miniapp',
    description:
      '被推荐人首单完成（防刷校验通过后发出；事件主体=推荐人，推荐首单奖入口；dedupeKey=referral-first-order:<referralId> 幂等）',
    payloadSchema: ReferralFirstOrderCompletedPayload,
  },
  {
    type: 'referral.friend_first_order_completed',
    category: 'referral',
    source: 'miniapp',
    description:
      '被推荐人首单完成·被推荐人视角（与 referral.first_order_completed 同一防刷结论的双投递；事件主体=被推荐人，新人奖励按首单发放的入口；dedupeKey=referral-friend-first-order:<referralId> 幂等）',
    payloadSchema: ReferralFirstOrderCompletedPayload,
  },
  // ─── 一物一码入站事件（B-P1 货事件 D1 + M3-R 顾客类 2026-12-08）─────────────────
  // 必须先登记再发布：EventService.emit 对未登记类型静默丢弃（总纲 E2 / 推进计划 §六.2）。
  // 事件名 = OUTBOX_EVENT_TYPES 本名。载荷宽松校验（looseObject）。
  ...ITEMCODE_EVENT_TYPES.map(
    (type): EventTypeDef => ({
      type,
      category:
        type === ORG_PROJECTION_EVENT_TYPE
          ? 'lifecycle'
          : type.includes('stock.warning')
            ? 'risk'
            : type.startsWith('staff.')
              ? 'lifecycle'
              : 'trade',
      source: 'itemcode',
      description: `一物一码入站事件 ${type}（收件箱幂等 → 登记式规则建/关任务）`,
      payloadSchema:
        type === ORG_PROJECTION_EVENT_TYPE
          ? OrgProjectionPayloadSchema
          : ItemcodeEventPayloadSchema,
    }),
  ),
  // ─── 商城本地任务规则事件（M3-R）───
  {
    type: 'order.shipped',
    category: 'trade',
    source: 'mall',
    description: '订单发货（admin shipOrder；前置顾客绑定门店的发货后跟进任务入口）',
    payloadSchema: OrderRefPayload,
  },
  // ─── 主数据托管模式切换审计（item 234 P1）───
  {
    type: 'masterdata.mode_changed',
    category: 'lifecycle',
    source: 'system',
    description:
      '主数据托管模式切换（仅超管；记录操作人、前后模式、预检摘要与是否强制确认；MONO→LOCAL 回退同样记审计）',
    payloadSchema: MasterDataModeChangedPayload,
  },
];

export const EVENT_CATALOG: Record<string, EventTypeDef> = Object.fromEntries(
  defs.map((d) => [d.type, d]),
);

/** 全部事件类型（Admin 下拉选项等场景） */
export const EVENT_TYPES = defs.map((d) => d.type);

export function getEventTypeDef(type: string): EventTypeDef | undefined {
  return EVENT_CATALOG[type];
}

// ─── emit 入口 schema ───────────────────────────────────────────────

/**
 * EventService.emit 的输入契约。身份键冗余存储（contactId/userId/externalUserId），
 * 为 OneID 落地后回填留口；occurredAt 缺省 now（业务发生时间，KF 同步会迟到需显式传）。
 */
export const EmitEventSchema = z.object({
  type: z.string().min(1),
  source: z.enum(EVENT_SOURCES).optional(),
  contactId: z.string().optional(),
  userId: z.string().optional(),
  externalUserId: z.string().optional(),
  sessionId: z.string().optional(),
  payload: z.unknown().optional(),
  dedupeKey: z.string().max(191).optional(),
  occurredAt: z.coerce.date().optional(),
});
export type EmitEventInput = z.infer<typeof EmitEventSchema>;

/** event.list 查询输入（管理端只读） */
export const ListEventsSchema = z.object({
  contactId: z.string().optional(),
  userId: z.string().optional(),
  externalUserId: z.string().optional(),
  type: z.string().optional(),
  category: z.enum(EVENT_CATEGORIES).optional(),
  since: z.coerce.date().optional(),
  until: z.coerce.date().optional(),
  limit: z.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
});
export type ListEventsInput = z.infer<typeof ListEventsSchema>;
