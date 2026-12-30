import { z } from 'zod';

// ============================================
// 员工端顾客面契约（M3-C，方案 §四；staffapp 前端照此开发，字段名勿改）
// 端点组：GET /api/staff/customers*、GET /api/staff/customers/:id/phone、
//         POST /api/staff/customers/:id/memories、POST /api/staff/memories/:id/confirm、
//         DELETE /api/staff/memories/:id
// 红线：列表/详情/工具输出手机号一律打码（phoneMasked），真实号码仅拨号端点返回并写审计行。
// ============================================

/** 列表查询（zod strict；query 归一后走此 schema） */
export const StaffCustomerListQuerySchema = z
  .object({
    /** 昵称模糊 / 手机号后 4 位（纯数字 4 位按尾号匹配，其余按昵称） */
    search: z.string().max(32).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type StaffCustomerListQuery = z.infer<typeof StaffCustomerListQuerySchema>;

/** 列表行（envelope 平铺：data/total/page/pageSize/totalPages，照资讯列表先例） */
export const StaffCustomerRowSchema = z.object({
  id: z.string(),
  nickname: z.string().nullable(),
  phoneMasked: z.string().nullable(),
  levelName: z.string().nullable(),
  pointsBalance: z.number().int(),
  boundStoreName: z.string().nullable(),
  boundBeauticianName: z.string().nullable(),
  /** 最近订单时间 ISO（无订单 null） */
  lastOrderAt: z.string().nullable(),
});
export type StaffCustomerRow = z.infer<typeof StaffCustomerRowSchema>;

/** 列表响应（TransformInterceptor 白名单键：data/total/page/pageSize/totalPages） */
export interface StaffCustomerListResponse {
  data: StaffCustomerRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

/** 手写记忆入参（type 白名单 = ContactMemoryType；subject 2-12 字可省略） */
export const StaffCustomerMemoryCreateSchema = z
  .object({
    type: z.enum(['PREFERENCE', 'TABOO', 'CYCLE', 'HISTORY', 'CONTEXT', 'AUTHORIZATION']),
    subject: z.string().min(1).max(12).optional(),
    content: z.string().min(1).max(200),
  })
  .strict();
export type StaffCustomerMemoryCreateInput = z.infer<typeof StaffCustomerMemoryCreateSchema>;

/** 记忆行（详情 memories 区 + 写入响应共用） */
export const StaffCustomerMemoryRowSchema = z.object({
  id: z.string(),
  type: z.string(),
  subject: z.string(),
  content: z.string(),
  sourceType: z.string(),
  status: z.string(),
  createdAt: z.string(),
});
export type StaffCustomerMemoryRow = z.infer<typeof StaffCustomerMemoryRowSchema>;

/** 手写记忆响应：memory 直落库（ACTIVE）；TABOO（过敏/健康类）带 cautionHint，前端二次确认后展示 */
export interface StaffCustomerMemoryCreateResponse {
  memory: StaffCustomerMemoryRow;
  /** 非 null = 过敏/健康类禁忌，前端弹二次确认（确认仅 UI 语义，不回传服务端） */
  cautionHint: string | null;
}

/** 确认/删除响应（统一 {ok:true}；越权/非本人名下一律 404 不泄露存在性） */
export interface StaffMemoryActionResponse {
  ok: boolean;
}

/** 订单摘要行（detail.recentOrders） */
export interface StaffCustomerOrderRow {
  id: string;
  orderNo: string;
  statusLabel: string;
  paidFen: number;
  createdAt: string;
  /** 商品名摘要（多商品「A ×2、B ×1」；明细缺失回落订单商品名） */
  itemSummary: string;
}

/** 券摘要行（detail.coupons） */
export interface StaffCustomerCouponRow {
  title: string;
  statusLabel: string;
  storeName: string | null;
  redeemedAt: string | null;
}

/** 测肤摘要（detail.skinSummary；绝不含 photoUrl——红线） */
export interface StaffCustomerSkinSummary {
  reportDate: string;
  skinType: string;
  concerns: string[];
  summary: string;
}

/** 一物一码活动行（detail.itemcode；mono query.customer_activity 映射，码值不透出） */
export interface StaffCustomerItemcodeRow {
  kind: 'scan' | 'sold' | 'performance';
  soldAt: string | null;
  productName: string | null;
  dealerName: string | null;
}

/** 任务摘要行（detail.tasks；范围过滤后本人可见的挂靠任务） */
export interface StaffCustomerTaskRow {
  id: string;
  taskType: string;
  /** 任务类型中文标签（与 /api/staff/tasks 统一契约） */
  taskTypeLabel: string;
  title: string | null;
  status: string;
  createdAt: string;
}

/** 顾客全貌（GET /api/staff/customers/:id） */
export interface StaffCustomerDetailResponse {
  profile: StaffCustomerRow & { /** 首次绑定时刻 ISO（无绑定 null） */ boundAt: string | null };
  recentOrders: StaffCustomerOrderRow[];
  coupons: StaffCustomerCouponRow[];
  skinSummary: StaffCustomerSkinSummary | null;
  memories: StaffCustomerMemoryRow[];
  tasks: StaffCustomerTaskRow[];
  /** 一物一码活动摘要（mono 通道不可用/未启用时 null，不阻塞详情） */
  itemcode: StaffCustomerItemcodeRow[] | null;
  /** 已归并企微联系人（侧栏记忆/画像来源存在） */
  contactLinked: boolean;
  /** 关联企微联系人的 externalUserId（"去会话"跳转用；无 Contact / 未绑定 externalUserId → null） */
  externalUserId: string | null;
}

// ============================================
// 状态中文标签（staffapp 直显；前端禁中文直传，一律 enum 映射——M5「已联系」教训）
// ============================================

/** 订单状态标签（schema.prisma OrderStatus 同名键） */
export const STAFF_ORDER_STATUS_LABELS: Record<string, string> = {
  PENDING: '待支付',
  PAID: '已支付',
  SHIPPED: '已发货',
  COMPLETED: '已完成',
  REFUNDING: '退款中',
  REFUNDED: '已退款',
  CANCELLED: '已取消',
};

/** 券状态标签（schema.prisma CouponStatus 同名键） */
export const STAFF_COUPON_STATUS_LABELS: Record<string, string> = {
  ISSUED: '未使用',
  REDEEMED: '已使用',
  EXPIRED: '已过期',
};

/** 记忆状态标签（schema.prisma ContactMemoryStatus 同名键） */
export const STAFF_MEMORY_STATUS_LABELS: Record<string, string> = {
  ACTIVE: '生效中',
  NEEDS_REVIEW: '待确认',
  SUPERSEDED: '已更新',
  RETIRED: '已删除',
};

/** 任务状态标签（schema.prisma CopilotTaskStatus 同名键） */
export const STAFF_TASK_STATUS_LABELS: Record<string, string> = {
  PENDING: '待跟进',
  DONE: '已完成',
  DISMISSED: '已忽略',
  EXPIRED: '已过期',
  CLOSED: '已关闭',
};

/** 手机号打码（列表/详情/工具出口单源）：138****5678；不足 7 位整串打码 */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return '****';
  return `${digits.slice(0, 3)}****${digits.slice(-4)}`;
}

/** TABOO（过敏/健康）类手写记忆的二次确认提示文案（契约字段 cautionHint 的取值） */
export const STAFF_MEMORY_TABOO_HINT =
  '该条为过敏/健康类禁忌，将置顶注入 AI 话术，请确认内容准确后再保存';
