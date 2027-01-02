import { z } from 'zod';
import { EVENT_CATALOG } from './event-catalog.js';
import { CouponKindSchema, CouponStoreScopeTypeSchema } from './store-coupon.js';
import { CouponApplyScopeTypeSchema, CouponValidityTypeSchema } from './welcome-gift.js';
import {
  STAFF_ROLE_TASK_MATRIX,
  STAFF_TASK_TYPES,
  StaffTaskSurfaceSchema,
  type StaffTaskType,
} from './staff-tasks.js';

// ============================================
// Auth Schemas
// ============================================

export const LoginSchema = z.object({
  username: z.string().min(1, '用户名不能为空'),
  password: z.string().min(1, '密码不能为空'),
});

export const RegisterSchema = z.object({
  username: z.string().min(3, 'Username must be at least 3 characters'),
  email: z.string().email('Invalid email format'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
});

export const RefreshTokenSchema = z.object({
  refreshToken: z.string(),
});

// ============================================
// User & Role Types
// ============================================

export interface User {
  id: string;
  username: string;
  email: string;
  firstName?: string;
  lastName?: string;
  avatar?: string;
  isActive: boolean;
  emailVerified?: Date;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  roles: Role[];
  permissions: string[]; // Format: "resource:action"
}

export interface Role {
  id: string;
  name: string;
  slug: string;
  level: number;
  description?: string;
  isSystem: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface Permission {
  id: string;
  resource: string;
  action: string;
  description?: string;
  createdAt: Date;
}

// ============================================
// Auth Response Types
// ============================================

export interface AuthResponse {
  user: User;
  accessToken: string;
  refreshToken: string;
}

export interface RefreshTokenResponse {
  accessToken: string;
  refreshToken: string;
}

// ============================================
// Permission Constants
// ============================================

export const PERMISSIONS = {
  USER: {
    CREATE: 'user:create',
    READ: 'user:read',
    UPDATE: 'user:update',
    DELETE: 'user:delete',
  },
  ADMIN: {
    CREATE: 'admin:create',
    READ: 'admin:read',
    UPDATE: 'admin:update',
    DELETE: 'admin:delete',
    MANAGE_ROLES: 'admin:manage_roles',
  },
  ROLE: {
    CREATE: 'role:create',
    READ: 'role:read',
    UPDATE: 'role:update',
    DELETE: 'role:delete',
  },
  PRODUCT: {
    CREATE: 'product:create',
    READ: 'product:read',
    UPDATE: 'product:update',
    DELETE: 'product:delete',
  },
  ORDER: {
    READ: 'order:read',
    REFUND: 'order:refund',
    SHIP: 'order:ship',
    CANCEL: 'order:cancel',
  },
  GIFT: {
    CREATE: 'gift:create',
    READ: 'gift:read',
    UPDATE: 'gift:update',
    DELETE: 'gift:delete',
  },
  ARTICLE: {
    CREATE: 'article:create',
    READ: 'article:read',
    UPDATE: 'article:update',
    DELETE: 'article:delete',
  },
  LEVEL: {
    CREATE: 'level:create',
    READ: 'level:read',
    UPDATE: 'level:update',
    DELETE: 'level:delete',
  },
  KNOWLEDGE: {
    CREATE: 'knowledge:create',
    READ: 'knowledge:read',
    UPDATE: 'knowledge:update',
    DELETE: 'knowledge:delete',
  },
  COUPON: {
    CREATE: 'coupon:create',
    READ: 'coupon:read',
    UPDATE: 'coupon:update',
    DELETE: 'coupon:delete',
  },
  POINTS: {
    READ: 'points:read',
    ADJUST: 'points:adjust',
  },
  LIVECODE: {
    CREATE: 'livecode:create',
    READ: 'livecode:read',
    UPDATE: 'livecode:update',
    DELETE: 'livecode:delete',
  },
  CONTACTTAG: {
    READ: 'contacttag:read',
    WRITE: 'contacttag:write',
  },
  COPILOTTASK: {
    READ: 'copilottask:read',
    WRITE: 'copilottask:write',
  },
  CONTACT: {
    READ: 'contact:read',
  },
  EMPLOYEE: {
    CREATE: 'employee:create',
    READ: 'employee:read',
    UPDATE: 'employee:update',
    DELETE: 'employee:delete',
  },
} as const;

export type PermissionString =
  (typeof PERMISSIONS)[keyof typeof PERMISSIONS][keyof (typeof PERMISSIONS)[keyof typeof PERMISSIONS]];

// ============================================
// Role Constants
// ============================================

export const ROLES = {
  SUPER_ADMIN: 'super_admin',
  ADMIN: 'admin',
  EDITOR: 'editor',
  VIEWER: 'viewer',
} as const;

export type RoleSlug = (typeof ROLES)[keyof typeof ROLES];

// ============================================
// User Management Schemas
// ============================================

export const UserSchema = z.object({
  id: z.string(),
  username: z.string(),
  email: z.string().email(),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  avatar: z.string().optional(),
  isActive: z.boolean(),
  emailVerified: z.date().optional().nullable(),
  lastLoginAt: z.date().optional().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const CreateUserSchema = z.object({
  username: z.string().min(3, '用户名至少3个字符'),
  email: z.string().email('邮箱格式无效'),
  password: z.string().min(8, '密码至少8个字符'),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
});

export const UpdateUserSchema = z.object({
  username: z.string().min(3).optional(),
  email: z.string().email().optional(),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  avatar: z.string().optional(),
  isActive: z.boolean().optional(),
});

export const UserListQuerySchema = z.object({
  page: z.number().int().positive().optional(),
  pageSize: z.number().int().positive().optional(),
  search: z.string().optional(),
  isActive: z.boolean().optional(),
  roleSlug: z.string().optional(),
});

export const AssignRoleSchema = z.object({
  userId: z.string(),
  roleId: z.string(),
});

export const BatchAssignRolesSchema = z.object({
  userIds: z.array(z.string()),
  roleIds: z.array(z.string()),
});

export const ResetPasswordSchema = z.object({
  userId: z.string(),
  newPassword: z.string().min(8, '密码至少8个字符'),
});

export type UserInput = z.infer<typeof UserSchema>;
export type CreateUserInput = z.infer<typeof CreateUserSchema>;
export type UpdateUserInput = z.infer<typeof UpdateUserSchema>;
export type UserListQueryInput = z.infer<typeof UserListQuerySchema>;
export type AssignRoleInput = z.infer<typeof AssignRoleSchema>;
export type BatchAssignRolesInput = z.infer<typeof BatchAssignRolesSchema>;
export type ResetPasswordInput = z.infer<typeof ResetPasswordSchema>;

// ============================================
// Role Management Schemas
// ============================================

export const RoleSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  description: z.string().optional(),
  level: z.number(),
  isSystem: z.boolean(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const CreateRoleSchema = z.object({
  name: z.string().min(1, '角色名称不能为空'),
  slug: z.string().min(1, '角色标识不能为空'),
  description: z.string().optional(),
  level: z.number().int().default(100),
});

export const UpdateRoleSchema = z.object({
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  level: z.number().int().optional(),
});

export const RoleListQuerySchema = z.object({
  page: z.number().int().positive().optional(),
  pageSize: z.number().int().positive().optional(),
  search: z.string().optional(),
});

export const UpdateRolePermissionsSchema = z.object({
  roleId: z.string(),
  permissionIds: z.array(z.string()),
});

export type RoleInput = z.infer<typeof RoleSchema>;
export type CreateRoleInput = z.infer<typeof CreateRoleSchema>;
export type UpdateRoleInput = z.infer<typeof UpdateRoleSchema>;
export type RoleListQueryInput = z.infer<typeof RoleListQuerySchema>;
export type UpdateRolePermissionsInput = z.infer<typeof UpdateRolePermissionsSchema>;

// ============================================
// WeCom (企业微信) Schemas
// ============================================

export const CreateWecomConfigSchema = z.object({
  name: z.string().min(1, '应用名称不能为空'),
  corpId: z.string().min(1, '企业ID不能为空'),
  token: z.string().min(1, 'Token不能为空'),
  encodingAESKey: z.string().length(43, 'EncodingAESKey必须为43个字符'),
  description: z.string().optional(),
  isActive: z.boolean().optional().default(true),
});

export const UpdateWecomConfigSchema = z.object({
  name: z.string().min(1).optional(),
  corpId: z.string().min(1).optional(),
  token: z.string().min(1).optional(),
  encodingAESKey: z.string().length(43).optional(),
  description: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
});

export type CreateWecomConfigInput = z.infer<typeof CreateWecomConfigSchema>;
export type UpdateWecomConfigInput = z.infer<typeof UpdateWecomConfigSchema>;

// ============================================
// 销售系统枚举 Schemas
// ============================================

export const IntentLevelSchema = z.enum(['UNKNOWN', 'LOW', 'MEDIUM', 'HIGH', 'CLOSING']);
export const ContactStatusSchema = z.enum(['ACTIVE', 'CONVERTED', 'ESCALATED', 'ARCHIVED']);
export const SessionStateSchema = z.enum([
  'GREETING',
  'NEEDS_DISCOVERY',
  'PRODUCT_MATCH',
  'OBJECTION_HANDLING',
  'CLOSING',
  'CONVERTED',
  'ESCALATED',
  'TIMED_OUT',
]);
export const MessageRoleSchema = z.enum(['user', 'assistant']);
export const MessageTypeSchema = z.enum(['TEXT', 'IMAGE', 'LINK_CARD', 'SYSTEM_NOTE']);

// 客户记忆枚举（ContactMemory，vision §8 六类 + 状态机；与 Prisma ContactMemoryType/Status 对齐）
export const ContactMemoryTypeSchema = z.enum([
  'PREFERENCE',
  'TABOO',
  'CYCLE',
  'HISTORY',
  'CONTEXT',
  'AUTHORIZATION',
]);
export const ContactMemoryStatusSchema = z.enum([
  'ACTIVE',
  'NEEDS_REVIEW',
  'SUPERSEDED',
  'RETIRED',
]);
export type ContactMemoryType = z.infer<typeof ContactMemoryTypeSchema>;
export type ContactMemoryStatus = z.infer<typeof ContactMemoryStatusSchema>;

// 记忆合并/注入常量（单源，api 与注入渲染共用）
export const MEMORY_ACTIVE_CONFIDENCE = 0.8; // ≥ 则 ACTIVE，否则 NEEDS_REVIEW
export const MEMORY_EXTRACT_CAP = 30; // 单次画像运行产出记忆条数上限
export const MEMORY_RETRACT_CAP = 10; // 单次废弃条数上限
export const MEMORY_PROMPT_MAX_ITEMS = 40; // 注入 prompt 条数预算
export const MEMORY_PROMPT_MAX_CHARS = 2000; // 注入 prompt 字符预算
export const MEMORY_WEIGHT_DEFAULT = 3; // 重要性 1-5 中位兜底（存量行/LLM 未产出/人工行）
export const PROFILE_POINTS_CAP = 8; // 画像要点条数上限（概览 3 条 + 展开其余）

// 标签词表常量（受控运营轴：LLM 只能从 ACTIVE 词表选词，新词走 suggestedTags 待审）
export const TAG_NAME_MAX = 12; // 标签词长度上限（与既有 Contact.tags 清洗 slice 对齐）
export const TAG_SUGGESTION_MAX = 5; // 单次画像运行建议新词上限
export const TAG_VOCAB_PROMPT_MAX_WORDS = 60; // 画像 prompt 词表注入上限（词数）
export const TAG_VOCAB_PROMPT_MAX_CHARS = 600; // 画像 prompt 词表注入上限（字符双保险）
export const TAG_VOCAB_COMPILE_MAX_WORDS = 40; // 分群编译词表注入上限（该 prompt 紧凑）

/** 记忆合并匹配键（与 ContactMemory.stableKey 同一函数，防 api/shared 漂移） */
export function normalizeMemoryKey(type: string, subject: string): string {
  return `${type}:${subject.trim().toLowerCase()}`;
}

// ============================================
// Contact Schemas
// ============================================

export const CreateContactSchema = z.object({
  openId: z.string().min(1, 'openId 不能为空'),
  unionId: z.string().optional(),
  userId: z.string().optional(),
  externalUserId: z.string().optional(),
  nickname: z.string().optional(),
  avatarUrl: z.string().optional(),
  phone: z.string().optional(),
  utmSource: z.string().optional(),
  utmMedium: z.string().optional(),
  utmCampaign: z.string().optional(),
  utmContent: z.string().optional(),
});

export const UpdateContactSchema = z.object({
  nickname: z.string().optional(),
  avatarUrl: z.string().optional(),
  phone: z.string().optional(),
  status: ContactStatusSchema.optional(),
  intentLevel: IntentLevelSchema.optional(),
  userId: z.string().nullable().optional(),
  externalUserId: z.string().nullable().optional(),
  ownerEmployeeId: z.string().max(50).nullable().optional(), // 归属销售（任务派单依据）
  tags: z
    .array(
      z.object({
        name: z.string(),
        source: z.string(), // CHANNEL / LIVECODE / BEHAVIOR
        refId: z.string().optional(),
        at: z.string().optional(),
      }),
    )
    .optional(),
  metadata: z.record(z.string(), z.any()).nullable().optional(),
});

export const ContactListQuerySchema = z.object({
  page: z.number().int().positive().optional(),
  pageSize: z.number().int().positive().optional(),
  search: z.string().optional(),
  status: ContactStatusSchema.optional(),
  intentLevel: IntentLevelSchema.optional(),
});

// ============================================
// ConversationSession Schemas
// ============================================

export const CreateConversationSessionSchema = z.object({
  contactId: z.string().min(1, 'contactId 不能为空'),
  sessionKey: z.string().min(1, 'sessionKey 不能为空'),
});

export const UpdateConversationSessionSchema = z.object({
  state: SessionStateSchema.optional(),
  intentLevel: IntentLevelSchema.optional(),
  turnCount: z.number().int().min(0).optional(),
});

// ============================================
// ConversationMessage Schemas
// ============================================

export const CreateConversationMessageSchema = z.object({
  sessionId: z.string().min(1, 'sessionId 不能为空'),
  role: MessageRoleSchema,
  type: MessageTypeSchema.optional().default('TEXT'),
  content: z.string().min(1, '消息内容不能为空'),
  aiIntentLevel: IntentLevelSchema.optional(),
  aiConfidence: z.number().min(0).max(1).optional(),
  sendPaymentCard: z.boolean().optional().default(false),
  recommendedProductId: z.string().optional(),
  escalationReason: z.string().optional(),
  internalNote: z.string().optional(),
});

// ============================================
// 销售系统类型导出
// ============================================

export type IntentLevel = z.infer<typeof IntentLevelSchema>;
export type ContactStatus = z.infer<typeof ContactStatusSchema>;
export type SessionState = z.infer<typeof SessionStateSchema>;
export type MessageRole = z.infer<typeof MessageRoleSchema>;
export type MessageType = z.infer<typeof MessageTypeSchema>;

export type CreateContactInput = z.infer<typeof CreateContactSchema>;
export type UpdateContactInput = z.infer<typeof UpdateContactSchema>;
export type ContactListQueryInput = z.infer<typeof ContactListQuerySchema>;
export type CreateConversationSessionInput = z.infer<typeof CreateConversationSessionSchema>;
export type UpdateConversationSessionInput = z.infer<typeof UpdateConversationSessionSchema>;
export type CreateConversationMessageInput = z.infer<typeof CreateConversationMessageSchema>;

// ============================================
// Product Schemas
// ============================================

export const ProductStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']);
export const BillingCycleSchema = z.enum(['MONTHLY', 'YEARLY', 'ONE_TIME', 'LIFETIME']);

export const StoreStatusSchema = z.enum(['ACTIVE', 'INACTIVE']);

export const ProductBeautyMetaSchema = z.object({
  /** 测肤困扰标签（六词表）：测肤报告居家搭配按此匹配商品 */
  concerns: z.array(z.string().min(1).max(20)).max(6).optional(),
});
export type ProductBeautyMeta = z.infer<typeof ProductBeautyMetaSchema>;

export const CreateProductSchema = z.object({
  name: z.string().min(1, '产品名称不能为空'),
  slug: z.string().min(1, '产品标识不能为空'),
  description: z.string().optional(),
  shortDescription: z.string().optional(),
  coverImage: z.string().optional(),
  images: z.array(z.string()).optional().default([]),
  category: z.string().optional(),
  categoryId: z.string().min(1).nullable().optional(),
  priceFen: z.number().int().positive('价格必须为正整数'),
  originalPriceFen: z.number().int().positive().optional(),
  billingCycle: BillingCycleSchema.optional().default('ONE_TIME'),
  features: z.array(z.string()).optional().default([]),
  trialDays: z.number().int().min(0).optional(),
  status: ProductStatusSchema.optional().default('DRAFT'),
  stock: z.number().int().min(0).nullable().optional(), // 售卖库存；null/不填 = 不限，0 = 售罄
  lowStockThreshold: z.number().int().min(0).nullable().optional(), // 商品级低库存预警阈值；null/不填 = 走全局设置
  marketingOnly: z.boolean().optional(), // 营销辅助品：true=顾客侧浏览入口不展示，仅营销动作直达与员工侧可见
  sort: z.number().int().optional().default(0),
  beautyMeta: ProductBeautyMetaSchema.optional(),
});

export const UpdateProductSchema = z.object({
  name: z.string().min(1).optional(),
  slug: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  shortDescription: z.string().nullable().optional(),
  coverImage: z.string().nullable().optional(),
  images: z.array(z.string()).optional(),
  category: z.string().nullable().optional(),
  categoryId: z.string().min(1).nullable().optional(),
  priceFen: z.number().int().positive().optional(),
  originalPriceFen: z.number().int().positive().nullable().optional(),
  billingCycle: BillingCycleSchema.optional(),
  features: z.array(z.string()).optional(),
  trialDays: z.number().int().min(0).nullable().optional(),
  status: ProductStatusSchema.optional(),
  stock: z.number().int().min(0).nullable().optional(),
  lowStockThreshold: z.number().int().min(0).nullable().optional(),
  marketingOnly: z.boolean().optional(),
  sort: z.number().int().optional(),
  beautyMeta: ProductBeautyMetaSchema.nullable().optional(),
});

// ============================================
// 库存管理（Inventory）契约
// ============================================

/**
 * 库存状态四态（列表行）+ ALL（筛选用全部）：
 * - OUT: stock === 0
 * - UNLIMITED: stock === null（不限库存）
 * - LOW: stock != null && stock > 0 && stock <= 阈值
 * - NORMAL: 其余（stock > 阈值）
 */
export const InventoryStockStateSchema = z.enum(['ALL', 'NORMAL', 'LOW', 'OUT', 'UNLIMITED']);
export type InventoryStockState = z.infer<typeof InventoryStockStateSchema>;

export const InventoryAdjustModeSchema = z.enum(['SET', 'DELTA']);
export type InventoryAdjustMode = z.infer<typeof InventoryAdjustModeSchema>;

export const ProductStockLogTypeSchema = z.enum([
  'INIT',
  'RESERVE',
  'RESTORE',
  'ADJUST_SET',
  'ADJUST_DELTA',
]);
export type ProductStockLogType = z.infer<typeof ProductStockLogTypeSchema>;

/** 管理端库存调整可选原因（人工调整必填；系统流水另有「新建商品」「商品编辑」「超时关单回补」「退款回补」等固定文案） */
export const INVENTORY_ADJUST_REASONS = [
  '采购入库',
  '退货入库',
  '盘盈',
  '盘亏',
  '损耗',
  '其他',
] as const;
export type InventoryAdjustReason = (typeof INVENTORY_ADJUST_REASONS)[number];

export const InventoryListInputSchema = z.object({
  keyword: z.string().trim().optional(),
  categoryId: z.string().optional(),
  stockState: InventoryStockStateSchema.optional(),
  status: ProductStatusSchema.optional(),
  page: z.number().int().positive().optional(),
  pageSize: z.number().int().positive().max(100).optional(),
});
export type InventoryListInput = z.infer<typeof InventoryListInputSchema>;

export interface InventoryListItem {
  id: string;
  name: string;
  slug: string;
  coverImage: string | null;
  categoryId: string | null;
  categoryName: string | null;
  status: z.infer<typeof ProductStatusSchema>;
  stock: number | null;
  lowStockThreshold: number | null;
  /** 生效阈值（lowStockThreshold ?? 全局设置 ?? 5） */
  effectiveThreshold: number;
  isLow: boolean;
  stockState: Exclude<InventoryStockState, 'ALL'>;
  updatedAt: Date;
  /** 最近一条人工调整（ADJUST_SET / ADJUST_DELTA）；无则 null */
  lastAdjustment: { createdAt: Date; operatorName: string | null } | null;
}

export interface InventorySummary {
  totalProducts: number;
  outCount: number;
  lowCount: number;
  unlimitedCount: number;
}

export interface InventoryListResponse {
  list: InventoryListItem[];
  /** 筛选后总数（summary 为全量未软删商品口径） */
  total: number;
  page: number;
  pageSize: number;
  summary: InventorySummary;
}

export const InventoryAdjustInputSchema = z.object({
  productId: z.string().min(1, '商品 ID 不能为空'),
  mode: InventoryAdjustModeSchema,
  quantity: z.number().int('数量必须为整数'),
  reason: z.string().trim().min(1, '调整原因不能为空').max(50, '调整原因最多 50 个字符'),
  note: z.string().trim().max(200, '备注最多 200 个字符').optional(),
});
export type InventoryAdjustInput = z.infer<typeof InventoryAdjustInputSchema>;

export interface InventoryLogItem {
  id: string;
  productId: string;
  productName: string | null;
  type: ProductStockLogType;
  delta: number;
  beforeStock: number | null;
  afterStock: number | null;
  orderId: string | null;
  orderNo: string | null;
  reason: string | null;
  note: string | null;
  operatorId: string | null;
  operatorName: string | null;
  createdAt: Date;
}

export const InventoryLogsInputSchema = z.object({
  productId: z.string().optional(),
  type: ProductStockLogTypeSchema.optional(),
  /** ISO 时间字符串（含边界） */
  from: z.string().optional(),
  to: z.string().optional(),
  page: z.number().int().positive().optional(),
  pageSize: z.number().int().positive().max(100).optional(),
});
export type InventoryLogsInput = z.infer<typeof InventoryLogsInputSchema>;

export interface InventoryLogsResponse {
  list: InventoryLogItem[];
  total: number;
  page: number;
  pageSize: number;
}

export const InventorySettingsSchema = z.object({
  lowStockThreshold: z.number().int().positive('低库存预警阈值必须为正整数').max(100000),
});
export type InventorySettings = z.infer<typeof InventorySettingsSchema>;

// ============================================
// 商城商品分类（ProductCategory，单级）
// ============================================

export const ProductCategoryStatusSchema = z.enum(['ACTIVE', 'ARCHIVED']);
export type ProductCategoryStatus = z.infer<typeof ProductCategoryStatusSchema>;

export const CreateProductCategorySchema = z.object({
  name: z.string().trim().min(1, '分类名称不能为空').max(30, '分类名称最多30个字符'),
  sort: z.number().int().optional().default(0),
  status: ProductCategoryStatusSchema.optional().default('ACTIVE'),
  /** 仅展示不售卖：该分类下商品仅展示，用户端不可加购/下单 */
  displayOnly: z.boolean().optional().default(false),
});
export type CreateProductCategoryInput = z.infer<typeof CreateProductCategorySchema>;

export const UpdateProductCategorySchema = z.object({
  name: z.string().trim().min(1, '分类名称不能为空').max(30, '分类名称最多30个字符').optional(),
  sort: z.number().int().optional(),
  status: ProductCategoryStatusSchema.optional(),
  displayOnly: z.boolean().optional(),
});
export type UpdateProductCategoryInput = z.infer<typeof UpdateProductCategorySchema>;

/** 商品 DTO 派生字段（非 Product 表列）：由所属分类 displayOnly 派生，服务端出口平铺 */
export const ProductDisplayOnlySchema = z.object({
  displayOnly: z.boolean(),
});
export type ProductDisplayOnlyFields = z.infer<typeof ProductDisplayOnlySchema>;

// ============================================
// Article Schemas（资讯内容）
// ============================================

export const ArticleStatusSchema = z.enum(['DRAFT', 'PUBLISHED', 'OFFLINE']);

// 受众（M5-N1，schema.prisma ArticleAudience 同名）：公开端出 CUSTOMER/BOTH，员工端出 STAFF/BOTH
export const ArticleAudienceSchema = z.enum(['CUSTOMER', 'STAFF', 'BOTH']);

// 展示类型（schema.prisma ArticleDisplayType 同名）：普通=资讯列表；头图=顶部头图位；弹窗=打开首页/资讯弹窗
export const ArticleDisplayTypeSchema = z.enum(['NORMAL', 'BANNER', 'POPUP']);

/** 员工端资讯分类建议（category 仍是自由文本，这里只做 admin 输入建议与 staffapp chips 聚合词表） */
export const ARTICLE_STAFF_CATEGORY_SUGGESTIONS = [
  '销售技巧',
  '产品知识',
  '行业动态',
  '平台规则',
  '公司动态',
] as const;

export const CreateArticleSchema = z.object({
  title: z.string().min(1, '标题不能为空').max(100, '标题最多100个字符'),
  summary: z.string().optional(),
  coverImage: z.string().optional(),
  content: z.string().min(1, '内容不能为空'),
  category: z.string().optional(),
  audience: ArticleAudienceSchema.optional().default('CUSTOMER'), // 缺省 CUSTOMER：存量调用零感知
  displayType: ArticleDisplayTypeSchema.optional().default('NORMAL'), // 缺省 NORMAL：存量调用零感知
  isPinned: z.boolean().optional().default(false),
  isPopup: z.boolean().optional().default(false),
  status: ArticleStatusSchema.optional().default('DRAFT'),
  sort: z.number().int().optional().default(0),
});

export const UpdateArticleSchema = z.object({
  title: z.string().min(1).max(100).optional(),
  summary: z.string().nullable().optional(),
  coverImage: z.string().nullable().optional(),
  content: z.string().min(1).optional(),
  category: z.string().nullable().optional(),
  audience: ArticleAudienceSchema.optional(),
  displayType: ArticleDisplayTypeSchema.optional(),
  isPinned: z.boolean().optional(),
  isPopup: z.boolean().optional(),
  status: ArticleStatusSchema.optional(),
  sort: z.number().int().optional(),
});

/** 员工端资讯列表查询（GET /api/staff/info，M5-N1）：zod strict，入参拒绝未声明字段 */
export const StaffInfoListQuerySchema = z
  .object({
    category: z.string().min(1).max(50).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type StaffInfoListQuery = z.infer<typeof StaffInfoListQuerySchema>;

// ============================================
// 资讯评论与 AI 总结（M5-N2）：评论/点赞/总结契约
// ============================================

/** 评论作者类型（schema.prisma ArticleCommentAuthorType 同名）：顾客/员工/总部官方回复 */
export const ArticleCommentAuthorTypeSchema = z.enum(['USER', 'STAFF', 'ADMIN_OFFICIAL']);
export type ArticleCommentAuthorType = z.infer<typeof ArticleCommentAuthorTypeSchema>;

/** 评论状态：先发后审——VISIBLE 即显，HIDDEN = admin 下架（全端不可见） */
export const ArticleCommentStatusSchema = z.enum(['VISIBLE', 'HIDDEN']);
export type ArticleCommentStatus = z.infer<typeof ArticleCommentStatusSchema>;

/** 点赞身份（schema.prisma ArticleCommentIdentityType 同名）：员工与顾客身份分开计数互不串 */
export const ArticleCommentIdentityTypeSchema = z.enum(['USER', 'STAFF']);
export type ArticleCommentIdentityType = z.infer<typeof ArticleCommentIdentityTypeSchema>;

/** AI 总结缓存结构（articles.aiSummary）：三要点 + 「和你有关」takeaway；免责条由前端渲染 */
export const ArticleAiSummarySchema = z.object({
  points: z.array(z.string().min(1)).length(3),
  takeaway: z.string().min(1),
  generatedAt: z.string(), // ISO DateTime
  model: z.string().optional(),
});
export type ArticleAiSummary = z.infer<typeof ArticleAiSummarySchema>;

/** 员工/顾客留言入参（两端共用同一条校验） */
export const CreateArticleCommentSchema = z
  .object({
    content: z.string().trim().min(1, '评论内容不能为空').max(500, '评论最多500个字符'),
  })
  .strict();

/** 公开评论列表查询（GET /api/articles/:id/comments）：zod strict，入参拒绝未声明字段 */
export const ArticleCommentListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type ArticleCommentListQuery = z.infer<typeof ArticleCommentListQuerySchema>;

// ============================================
// 员工端营销内容派发（M5-M1）：列表查询 / 发布回填 / 回执状态 / admin 派发范围
// ============================================

/** 员工可见的内容任务状态（有范围标记的 READY/EXPORTED/DISTRIBUTING/DISTRIBUTED 才可见；纯企微派发不出现） */
export const STAFF_CONTENT_VISIBLE_STATUSES = [
  'READY',
  'EXPORTED',
  'DISTRIBUTING',
  'DISTRIBUTED',
] as const;

/** 回执状态：已派达（首次访问即建）→ 已成稿（M5-M2）→ 已回填发布 */
export const STAFF_CONTENT_RECEIPT_STATUSES = ['ALLOCATED', 'REMIXED', 'PUBLISHED'] as const;
export const StaffContentReceiptStatusSchema = z.enum(STAFF_CONTENT_RECEIPT_STATUSES);
export type StaffContentReceiptStatus = (typeof STAFF_CONTENT_RECEIPT_STATUSES)[number];
export const STAFF_CONTENT_RECEIPT_STATUS_LABELS: Record<StaffContentReceiptStatus, string> = {
  ALLOCATED: '已派达',
  REMIXED: '已成稿',
  PUBLISHED: '已发布',
};

/** 员工端列表筛选：all=全部派发 / pending=未回填发布 / published=已回填 */
export const STAFF_CONTENT_FILTERS = ['all', 'pending', 'published'] as const;
export const StaffContentFilterSchema = z.enum(STAFF_CONTENT_FILTERS);

/** 员工端内容列表查询（GET /api/staff/content，M5-M1）：zod strict，入参拒绝未声明字段 */
export const StaffContentListQuerySchema = z
  .object({
    filter: StaffContentFilterSchema.default('all'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type StaffContentListQuery = z.infer<typeof StaffContentListQuerySchema>;

/** 发布回填平台（红线：AI 只出草稿，发布是员工在平台手动完成后回填） */
export const STAFF_CONTENT_PUBLISH_PLATFORMS = ['WECOM_MOMENT', 'XIAOHONGSHU', 'DOUYIN'] as const;
export const StaffContentPublishPlatformSchema = z.enum(STAFF_CONTENT_PUBLISH_PLATFORMS);
export type StaffContentPublishPlatform = (typeof STAFF_CONTENT_PUBLISH_PLATFORMS)[number];
export const STAFF_CONTENT_PUBLISH_PLATFORM_LABELS: Record<StaffContentPublishPlatform, string> = {
  WECOM_MOMENT: '企微朋友圈',
  XIAOHONGSHU: '小红书',
  DOUYIN: '抖音',
};

/** 发布回填入参（POST /api/staff/content/:id/publish） */
export const StaffContentPublishInputSchema = z
  .object({ platform: StaffContentPublishPlatformSchema })
  .strict();
export type StaffContentPublishInput = z.infer<typeof StaffContentPublishInputSchema>;

// —— 一键成稿（M5-M2）：POST /api/staff/content/:id/remix ——
// staffapp 成稿页契约（勿改字段名）：三平台结构化产物 + 合规提示条（fixed）。
// 平台键用 fx|xhs|dy（前端短键），与发布回填的 WECOM_MOMENT 等枚举并存互不混用；
// receipt.remix 缓存即按 fx|xhs|dy 键。

/** 一键成稿平台（请求入参与缓存键；fx=企微朋友圈 xhs=小红书 dy=抖音） */
export const STAFF_CONTENT_REMIX_PLATFORMS = ['fx', 'xhs', 'dy'] as const;
export const StaffContentRemixPlatformSchema = z.enum(STAFF_CONTENT_REMIX_PLATFORMS);
export type StaffContentRemixPlatform = (typeof STAFF_CONTENT_REMIX_PLATFORMS)[number];
export const STAFF_CONTENT_REMIX_PLATFORM_LABELS: Record<StaffContentRemixPlatform, string> = {
  fx: '企微朋友圈',
  xhs: '小红书',
  dy: '抖音',
};

/** 一键成稿入参（zod strict）：refresh=true 忽略缓存重写覆盖 */
export const StaffContentRemixInputSchema = z
  .object({
    platform: StaffContentRemixPlatformSchema,
    refresh: z.boolean().optional(),
  })
  .strict();
export type StaffContentRemixInput = z.infer<typeof StaffContentRemixInputSchema>;

/** 朋友圈成稿：文案 + 配图建议 */
export type StaffRemixFxContent = { text: string; images: string[]; hint: string };
/** 小红书成稿：3 候选标题（主推在前）+ 正文 + 标签 + 配图建议 */
export type StaffRemixXhsContent = {
  titles: string[];
  body: string;
  tags: string[];
  images: string[];
  hint: string;
};
/** 抖音成稿：前 3 秒钩子 + 分镜表 [时间段, 画面, 台词] + 拍摄提示 */
export type StaffRemixDyContent = { hook: string; shots: string[][]; tags: string[]; tip: string };

/** 单平台成稿产物（content 只含所请求平台键） */
export type StaffRemixPlatformContent =
  | StaffRemixFxContent
  | StaffRemixXhsContent
  | StaffRemixDyContent;

/** remix 响应（staffapp 照此渲染）：cached=走缓存未调模型；fixed=合规自动改写提示（无命中 null）；content 按平台键取值且只含所请求平台键 */
export type StaffContentRemixResult = {
  platform: StaffContentRemixPlatform;
  cached: boolean;
  fixed: string | null;
  content: Partial<Record<StaffContentRemixPlatform, StaffRemixPlatformContent>>;
};

/** receipt.remix[platform] 缓存行（含生成时间；refresh 覆盖重写） */
export type StaffContentRemixCacheEntry = {
  content: StaffRemixPlatformContent;
  fixed: string | null;
  generatedAt: string;
};
export type StaffContentRemixCache = Partial<
  Record<StaffContentRemixPlatform, StaffContentRemixCacheEntry>
>;

// LLM 出参宽容收敛（ContentCopyRawSchema 模式）：文本类字段 trim+去空，数组截断；
// 必填主字段缺失/为空 → null（调用方按解析失败重试一次后 503）。
const remixTextList = (max: number) =>
  z
    .array(z.unknown())
    .transform((items) =>
      items
        .map((t) => String(t).trim())
        .filter(Boolean)
        .slice(0, max),
    )
    .catch([]);

const StaffRemixFxRawSchema = z.object({
  text: z
    .string()
    .transform((t) => t.trim())
    .catch(''),
  images: remixTextList(9),
  hint: z
    .string()
    .nullish()
    .transform((v) => (v ?? '').trim())
    .catch(''),
});

const StaffRemixXhsRawSchema = z.object({
  titles: remixTextList(3),
  body: z
    .string()
    .transform((t) => t.trim())
    .catch(''),
  tags: remixTextList(10),
  images: remixTextList(9),
  hint: z
    .string()
    .nullish()
    .transform((v) => (v ?? '').trim())
    .catch(''),
});

/** 分镜行宽容化为 [时间段, 画面, 台词] 三元字符串（非数组行丢弃，短行补空串） */
const remixShotRows = z
  .array(z.unknown())
  .transform((rows) =>
    rows
      .map((row) => {
        const cells = Array.isArray(row) ? row : [];
        const [time, visual, line] = cells.map((c) => String(c ?? '').trim());
        return [time ?? '', visual ?? '', line ?? ''];
      })
      .filter((cells) => cells.some((c) => c.length > 0))
      .slice(0, 8),
  )
  .catch([]);

const StaffRemixDyRawSchema = z.object({
  hook: z
    .string()
    .transform((t) => t.trim())
    .catch(''),
  shots: remixShotRows,
  tags: remixTextList(10),
  tip: z
    .string()
    .nullish()
    .transform((v) => (v ?? '').trim())
    .catch(''),
});

/**
 * 解析 LLM 单平台成稿产物为契约结构；必填主字段缺失/为空（fx.text /
 * xhs.titles+xhs.body / dy.hook+dy.shots）返回 null，调用方按解析失败重试一次后 503。
 */
export function parseStaffRemixContent(
  platform: StaffContentRemixPlatform,
  data: unknown,
): StaffRemixPlatformContent | null {
  if (platform === 'fx') {
    const r = StaffRemixFxRawSchema.safeParse(data);
    return r.success && r.data.text ? { ...r.data } : null;
  }
  if (platform === 'xhs') {
    const r = StaffRemixXhsRawSchema.safeParse(data);
    return r.success && r.data.titles.length > 0 && r.data.body ? { ...r.data } : null;
  }
  const r = StaffRemixDyRawSchema.safeParse(data);
  return r.success && r.data.hook && r.data.shots.length > 0 ? { ...r.data } : null;
}

/** 单平台成稿的全部文本字段（违禁词校验用，拼接后过 checkWords） */
export function collectStaffRemixTexts(
  platform: StaffContentRemixPlatform,
  content: StaffRemixPlatformContent,
): string[] {
  if (platform === 'fx') {
    const c = content as StaffRemixFxContent;
    return [c.text, ...c.images, c.hint];
  }
  if (platform === 'xhs') {
    const c = content as StaffRemixXhsContent;
    return [...c.titles, c.body, ...c.tags, ...c.images, c.hint];
  }
  const c = content as StaffRemixDyContent;
  return [c.hook, ...c.shots.flat(), ...c.tags, c.tip];
}

/**
 * admin「派发到员工端」范围（contentTask.dispatchToStaff，M5-M1）。
 * 三类范围各取一值可组合落库（拍平列：staffDealerExternalId+staffDealerPath /
 * staffStoreId / staffAccountId）；不做全品牌模式——第一版必选具体范围。
 * dealerPath 服务端按 dealer 字典 parentExternalId 链解析，不由客户端传。
 */
export const ContentTaskDispatchStaffScopeSchema = z
  .object({
    dealerExternalId: z.number().int().positive().optional(),
    storeExternalId: z.number().int().positive().optional(),
    staffAccountId: z.string().min(1).optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: '请至少选择一个派发范围（经销商/门店/指定员工）',
  });
export type ContentTaskDispatchStaffScope = z.infer<typeof ContentTaskDispatchStaffScopeSchema>;

// ============================================
// Order Schemas
// ============================================

export const OrderStatusSchema = z.enum([
  'PENDING',
  'PAID',
  'SHIPPED',
  'COMPLETED',
  'REFUNDING',
  'REFUNDED',
  'CANCELLED',
]);

/** 已支付口径（成交/营收统计共用）：含在途的 SHIPPED */
export const PAID_LIKE_STATUSES = ['PAID', 'SHIPPED', 'COMPLETED'] as const;

export const OrderSourceSchema = z.enum([
  'KF_SESSION',
  'MINIAPP',
  'ADMIN_MANUAL',
  'POINTS_REDEEM',
  'COUPON_REDEEM',
  'STORE',
  'STORE_COUPON',
]);

/**
 * 营收口径单源（成交/营收统计共用）：有效现金单来源，排除 0 元兑换单。
 * 消费方：overview-agg（工作台/boss 工具/企微日报）、sales.tools（营收趋势）。
 * STORE = 门店收银台单（扫码领取后 JSAPI 支付，真实现金流入）。
 */
export const REVENUE_ORDER_SOURCES = ['KF_SESSION', 'MINIAPP', 'ADMIN_MANUAL', 'STORE'] as const;

/** 订单商品明细入参（多商品合单；KF 打包建单 / 小程序购物车结算共用） */
export const OrderItemInputSchema = z.object({
  productId: z.string().min(1, '产品不能为空'),
  quantity: z.number().int().min(1).max(99).optional().default(1),
});
export type OrderItemInput = z.infer<typeof OrderItemInputSchema>;

export const CreateOrderSchema = z
  .object({
    contactId: z.string().min(1, '客户ID不能为空'),
    productId: z.string().min(1, '产品ID不能为空').optional(),
    items: z.array(OrderItemInputSchema).min(1).max(10).optional(),
    sessionId: z.string().optional(),
    quantity: z.number().int().min(1).optional().default(1),
    metadata: z.record(z.string(), z.any()).optional(),
  })
  .refine((d) => !!d.productId || !!d.items?.length, { message: '请选择商品' });

// 小程序用户下单（userId 由服务端从 JWT 注入，不收自客户端）
export const CreateMiniappOrderSchema = z
  .object({
    productId: z.string().min(1, '产品ID不能为空').optional(),
    quantity: z.number().int().min(1).optional().default(1),
    items: z.array(OrderItemInputSchema).min(1).max(10).optional(),
    addressId: z.string().min(1, '请选择收货地址'),
    /** 可选：分享进站携带的推荐码（兜底老客未建 ReferralRelation 或首单绑码竞态时的门店/美容师空写继承） */
    referralCode: z
      .string()
      .trim()
      .min(4)
      .max(32)
      .regex(/^[A-Za-z0-9]+$/)
      .optional(),
    /** 可选：使用商城抵扣券（MALL_DISCOUNT）实例 ID */
    couponId: z.string().min(1).optional(),
  })
  .refine((d) => !!d.productId || !!d.items?.length, { message: '请选择商品' });

export const ShipOrderSchema = z.object({
  shipCompany: z.string().min(1, '物流公司不能为空'),
  shipCompanyCode: z.string().min(1, '物流公司编码不能为空').optional(), // 微信运力编码（上报发货信息用）
  shipNo: z.string().min(1, '物流单号不能为空'),
});

export const RefundOrderSchema = z.object({
  refundReason: z.string().min(1, '退款原因不能为空'),
});

// 积分兑换单取消（退积分 + 回补库存），与现金退款互斥
export const CancelRedeemOrderSchema = z.object({
  cancelReason: z.string().min(1, '取消原因不能为空'),
});

// ============================================
// Address Schemas（小程序收货地址）
// ============================================

export const CreateAddressSchema = z.object({
  receiver: z.string().min(1, '收货人不能为空').max(50),
  phone: z.string().regex(/^1[3-9]\d{9}$/, '手机号格式不正确'),
  province: z.string().min(1, '省份不能为空'),
  city: z.string().min(1, '城市不能为空'),
  district: z.string().min(1, '区县不能为空'),
  detail: z.string().min(1, '详细地址不能为空').max(255),
  isDefault: z.boolean().optional().default(false),
});

export const UpdateAddressSchema = CreateAddressSchema.partial().extend({
  isDefault: z.boolean().optional(),
});

// ============================================
// 购物车 Schemas（小程序端；userId 服务端从 JWT 注入）
// ============================================

export const CartAddSchema = z.object({
  productId: z.string().min(1, '产品不能为空'),
  quantity: z.number().int().min(1).max(99).optional().default(1),
});

export const CartUpdateQuantitySchema = z.object({
  quantity: z.number().int().min(1, '数量至少为1').max(99, '数量最多为99'),
});

// ============================================
// 积分商城 Schemas（礼品 / 会员等级 / 积分）
// ============================================

export const GiftStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'OFFLINE']);

// 积分流水的程序枚举（DB 中 reasonCode 为 String，枚举收敛在此）
export const PointsReasonCodeSchema = z.enum([
  'REGISTER_WELCOME',
  'ORDER_PAID',
  'ORDER_REFUND_REVOKE', // 订单退款撤回支付所得积分
  'ORDER_REDEEM',
  'ORDER_REDEEM_REFUND',
  'ADMIN_ADJUST',
  'EXTERNAL_ORDER_REDEEM', // 公域订单核销领积分
  'MARKETING_GRANT', // 营销策略引擎发放（F13；metadata 带 strategyId/runId 可追溯）
]);

export const CreateGiftSchema = z.object({
  name: z.string().min(1, '礼品名称不能为空').max(50),
  description: z.string().optional(),
  coverImage: z.string().optional(),
  images: z.array(z.string()).optional().default([]),
  category: z.string().optional(),
  pointsPrice: z.number().int().positive('积分价必须为正整数'),
  cashPriceFen: z.number().int().min(0, '现金价格不能为负').optional().default(0),
  stock: z.number().int().min(0).optional().default(0),
  status: GiftStatusSchema.optional().default('DRAFT'),
  sort: z.number().int().optional().default(0),
});

export const UpdateGiftSchema = z.object({
  name: z.string().min(1).max(50).optional(),
  description: z.string().optional(),
  coverImage: z.string().nullable().optional(),
  images: z.array(z.string()).optional(),
  category: z.string().nullable().optional(),
  pointsPrice: z.number().int().positive().optional(),
  cashPriceFen: z.number().int().min(0, '现金价格不能为负').optional(),
  stock: z.number().int().min(0).optional(),
  status: GiftStatusSchema.optional(),
  sort: z.number().int().optional(),
});

export const CreateStoreSchema = z.object({
  name: z.string().min(1, '门店名称不能为空').max(50),
  code: z.string().max(30).optional(),
  image: z.string().max(500).optional(),
  address: z.string().max(200).optional(),
  phone: z.string().max(20).optional(),
  province: z.string().max(50).optional().nullable(),
  city: z.string().max(50).optional().nullable(),
  district: z.string().max(50).optional().nullable(),
  status: StoreStatusSchema.optional().default('ACTIVE'),
  sort: z.number().int().optional().default(0),
  remark: z.string().max(500).optional(),
  // 经纬度：区域码就近匹配用（手工建店需填写；一物一码同步的店自动带）
  latitude: z
    .number()
    .min(-90, '纬度范围 -90 ~ 90')
    .max(90, '纬度范围 -90 ~ 90')
    .nullable()
    .optional(),
  longitude: z
    .number()
    .min(-180, '经度范围 -180 ~ 180')
    .max(180, '经度范围 -180 ~ 180')
    .nullable()
    .optional(),
  liveCodeId: z.string().nullable().optional(),
});

export const UpdateStoreSchema = z.object({
  name: z.string().min(1).max(50).optional(),
  code: z.string().max(30).nullable().optional(),
  image: z.string().max(500).nullable().optional(),
  address: z.string().max(200).nullable().optional(),
  phone: z.string().max(20).nullable().optional(),
  province: z.string().max(50).nullable().optional(),
  city: z.string().max(50).nullable().optional(),
  district: z.string().max(50).nullable().optional(),
  status: StoreStatusSchema.optional(),
  sort: z.number().int().optional(),
  remark: z.string().max(500).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  liveCodeId: z.string().nullable().optional(),
});

/** 收银台开单（createdById 由服务端注入；金额由服务端按商品现价权威计算） */
export const CreatePosOrderSchema = z.object({
  storeId: z.string().min(1, '请选择门店'),
  items: z.array(OrderItemInputSchema).min(1).max(10),
  remark: z.string().max(200).optional(),
});

export const CreateMembershipLevelSchema = z.object({
  name: z.string().min(1, '等级名称不能为空').max(30),
  minGrowthValue: z.number().int().min(0, '成长值门槛不能为负'),
  icon: z.string().optional(),
  benefits: z.array(z.string()).optional().default([]),
  sort: z.number().int().optional().default(0),
  isActive: z.boolean().optional().default(true),
});

export const UpdateMembershipLevelSchema = z.object({
  name: z.string().min(1).max(30).optional(),
  minGrowthValue: z.number().int().min(0).optional(),
  icon: z.string().nullable().optional(),
  benefits: z.array(z.string()).optional(),
  sort: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

// ============================================
// 知识库节点（Copilot / KF 接待共享知识层）
// ============================================

export const KnowledgeNodeTypeSchema = z.enum(['ENTITY', 'POLICY', 'RECO']);
export const KnowledgeNodeStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']);

/** metadata 兼容 admin 表单传 JSON 字符串；空串归一为 undefined */
export const KnowledgeMetadataSchema = z
  .union([z.record(z.string(), z.any()), z.string()])
  .optional()
  .transform((v, ctx) => {
    if (v === undefined || v === null || v === '') return undefined;
    if (typeof v === 'string') {
      try {
        return JSON.parse(v) as Record<string, unknown>;
      } catch {
        ctx.addIssue({ code: 'custom', message: 'metadata 必须是合法 JSON' });
        return z.NEVER;
      }
    }
    return v;
  });

/** sourceUrl 兼容 admin 表单空串；归一为 undefined（知识条目的参考链接，KF 解答引用时下发） */
export const KnowledgeSourceUrlSchema = z
  .union([z.url().max(2048), z.literal('')])
  .optional()
  .transform((v) => (v === '' ? undefined : v));

export const CreateKnowledgeNodeSchema = z.object({
  nodeType: KnowledgeNodeTypeSchema,
  title: z.string().min(1, '标题不能为空').max(100),
  content: z.string().min(1, '内容不能为空').max(5000),
  metadata: KnowledgeMetadataSchema,
  sourceUrl: KnowledgeSourceUrlSchema,
  assetIds: z.array(z.string()).optional().default([]),
  status: KnowledgeNodeStatusSchema.optional().default('DRAFT'),
  sort: z.number().int().optional().default(0),
});

export const UpdateKnowledgeNodeSchema = z.object({
  nodeType: KnowledgeNodeTypeSchema.optional(),
  title: z.string().min(1).max(100).optional(),
  content: z.string().min(1).max(5000).optional(),
  metadata: KnowledgeMetadataSchema,
  sourceUrl: KnowledgeSourceUrlSchema,
  assetIds: z.array(z.string()).optional(),
  status: KnowledgeNodeStatusSchema.optional(),
  sort: z.number().int().optional(),
});

// ============================================
// 知识文档导入（KnowledgeDoc）—— F5.1：商家上传 PDF/Word/Excel/MD 文档
// 解析 → 分段 → LLM 提炼 → 自动形成 KnowledgeNode（confidence≥阈值 ACTIVE / 否则 DRAFT）
// 产线实体独立于 ContentAsset；文档删除级联软删其提炼条目
// ============================================

export const KnowledgeDocStatusSchema = z.enum([
  'UPLOADED',
  'PARSING',
  'EXTRACTING',
  'PARTIAL',
  'DONE',
  'FAILED',
]);
export type KnowledgeDocStatus = z.infer<typeof KnowledgeDocStatusSchema>;

export const KnowledgeDocMimeSchema = z.enum([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // .docx
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', // .xlsx
  'text/markdown',
  'text/plain',
]);

/** 上传元信息（REST 上传成功后随 create 提交） */
export const CreateKnowledgeDocSchema = z.object({
  fileName: z.string().min(1).max(255),
  assetUrl: z.string().min(1).max(1024),
  mimeType: KnowledgeDocMimeSchema,
  fileSize: z.number().int().positive(),
  fileHash: z.string().length(64), // sha256 hex
  force: z.boolean().optional().default(false), // hash 重复时前端弹窗确认后置 true
});
export type CreateKnowledgeDocInput = z.infer<typeof CreateKnowledgeDocSchema>;

export const KnowledgeDocSegmentStatSchema = z.object({
  index: z.number().int(),
  status: z.enum(['PENDING', 'DONE', 'FAILED']),
  nodeCount: z.number().int().default(0),
  deduped: z.number().int().default(0),
  error: z.string().max(500).optional(),
});
export type KnowledgeDocSegmentStat = z.infer<typeof KnowledgeDocSegmentStatSchema>;

/** admin 列表/抽屉展示记录 */
export const KnowledgeDocRecordSchema = z.object({
  id: z.string(),
  fileName: z.string(),
  assetUrl: z.string(),
  mimeType: z.string(),
  fileSize: z.number().int(),
  fileHash: z.string(),
  status: KnowledgeDocStatusSchema,
  parseError: z.string().nullable(),
  extractError: z.string().nullable(),
  segmentCount: z.number().int(),
  segmentStats: z.array(KnowledgeDocSegmentStatSchema).nullable(),
  extractedCount: z.number().int(),
  publishedCount: z.number().int(),
  draftCount: z.number().int(),
  truncated: z.boolean(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type KnowledgeDocRecord = z.infer<typeof KnowledgeDocRecordSchema>;

/** LLM 提炼输出契约（doc-extract zod 硬校验） */
export const KnowledgeExtractEntrySchema = z.object({
  nodeType: KnowledgeNodeTypeSchema,
  title: z.string().min(2).max(100),
  content: z.string().min(2).max(2000),
  confidence: z.number().min(0).max(1),
});
export const KnowledgeExtractOutputSchema = z.object({
  entries: z.array(KnowledgeExtractEntrySchema).max(5).default([]),
});
export type KnowledgeExtractOutput = z.infer<typeof KnowledgeExtractOutputSchema>;

// ============================================
// 内容素材（ContentAsset）—— F10 AI 内容助手 P1：素材库
// 图片/视频/文档的独立实体，供知识条目引用（KnowledgeNode.assetIds）；
// 检索命中该条目时 KnowledgeService.formatForPrompt 附「关联素材」行。
// ============================================

export const ContentAssetTypeSchema = z.enum(['IMAGE', 'VIDEO', 'DOC']);
export const ContentAssetSourceSchema = z.enum(['UPLOAD', 'GENERATED', 'PRODUCT']);
export const ContentAssetStatusSchema = z.enum(['ACTIVE', 'ARCHIVED']);

/** 可空文本字段兼容 admin 表单：空串与 null（Refine 编辑回填 Prisma nullable 字段）均归一为 undefined */
const EmptyToUndefined = z
  .union([z.string().max(500), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === '' || v === null || v === undefined ? undefined : v));

export const CreateContentAssetSchema = z.object({
  type: ContentAssetTypeSchema,
  source: ContentAssetSourceSchema.optional().default('UPLOAD'),
  assetUrl: z.string().min(1, '请先上传文件'),
  mimeType: z.string().min(1),
  size: z.coerce.number().int().nonnegative(), // admin 表单隐藏字段回传字符串
  caption: EmptyToUndefined,
  ownerType: EmptyToUndefined,
  ownerId: EmptyToUndefined,
  status: ContentAssetStatusSchema.optional().default('ACTIVE'),
});

export const UpdateContentAssetSchema = z.object({
  type: ContentAssetTypeSchema.optional(),
  assetUrl: z.string().min(1).optional(),
  mimeType: z.string().min(1).optional(),
  size: z.coerce.number().int().nonnegative().optional(),
  caption: EmptyToUndefined,
  ownerType: EmptyToUndefined,
  ownerId: EmptyToUndefined,
  status: ContentAssetStatusSchema.optional(),
});

export type ContentAssetType = z.infer<typeof ContentAssetTypeSchema>;
export type ContentAssetSource = z.infer<typeof ContentAssetSourceSchema>;
export type ContentAssetStatus = z.infer<typeof ContentAssetStatusSchema>;
export type CreateContentAssetInput = z.infer<typeof CreateContentAssetSchema>;
export type UpdateContentAssetInput = z.infer<typeof UpdateContentAssetSchema>;
export type CreateContentAssetPayload = z.input<typeof CreateContentAssetSchema>;
export type UpdateContentAssetPayload = z.input<typeof UpdateContentAssetSchema>;

// ============================================
// 内容任务（ContentTask）—— F10 AI 内容助手 P2：内容生产作业
// 与 CopilotTask 同层不同维度（客户维度 vs 内容维度），不合并（vision §4.1）；
// 生成 ≠ 下发：生成只回填 output，转朋友圈草稿须运营手动触发（content:publish），
// add_moment_task 下发与成员确认发表复用 moment 模块既有链路。
// 公域通道禁止注入 ContactMemory（vision §2.2 跨平台滥用数据，红线级）——
// 硬隔离判据即 CONTENT_TASK_CHANNELS[channel].private。
// ============================================

export const ContentTaskChannelSchema = z.enum([
  'WECOM_MOMENT',
  'XIAOHONGSHU',
  'DOUYIN',
  'GENERIC',
]);
export const ContentTaskContentTypeSchema = z.enum(['COPY', 'CAROUSEL', 'SCRIPT']);
export const ContentTaskStatusSchema = z.enum([
  'DRAFT',
  'GENERATING',
  'READY',
  'DISTRIBUTING',
  'DISTRIBUTED',
  'EXPORTED',
  'FAILED',
]);

/** 通道元数据（admin 展示 + 记忆硬隔离判据）：private=true 才允许消费 ContactMemory（本期仅企微朋友圈） */
export const CONTENT_TASK_CHANNELS: Record<
  ContentTaskChannel,
  { label: string; private: boolean }
> = {
  WECOM_MOMENT: { label: '企微朋友圈', private: true },
  XIAOHONGSHU: { label: '小红书', private: false },
  DOUYIN: { label: '抖音', private: false },
  GENERIC: { label: '通用', private: false },
};

export const CONTENT_TASK_CONTENT_TYPES: Record<ContentTaskContentType, string> = {
  COPY: '文案',
  CAROUSEL: '轮播图',
  SCRIPT: '脚本',
};

export const CONTENT_TASK_STATUSES: Record<ContentTaskStatus, string> = {
  DRAFT: '草稿',
  GENERATING: '生成中',
  READY: '待分发',
  DISTRIBUTING: '分发中',
  DISTRIBUTED: '已分发',
  EXPORTED: '已导出',
  FAILED: '失败',
};

export const CreateContentTaskSchema = z.object({
  title: z.string().min(1, '请填写标题').max(100),
  channel: ContentTaskChannelSchema,
  contentType: ContentTaskContentTypeSchema.optional().default('COPY'),
  brief: z.string().min(1, '请填写主题/目的').max(2000),
  productId: EmptyToUndefined,
  assetIds: z.array(z.string()).optional().default([]),
  assigneeId: EmptyToUndefined,
  styleTemplateId: EmptyToUndefined, // 风格模板（仅 CAROUSEL 消费；undefined = 默认基线，零回归）
  sourceType: EmptyToUndefined, // 触发源（P4 GENERATE_CONTENT 预留）；admin 表单不传
  sourceId: EmptyToUndefined,
});

export const UpdateContentTaskSchema = z.object({
  title: z.string().min(1).max(100).optional(),
  channel: ContentTaskChannelSchema.optional(),
  contentType: ContentTaskContentTypeSchema.optional(),
  brief: z.string().min(1).max(2000).optional(),
  productId: EmptyToUndefined,
  assetIds: z.array(z.string()).optional(),
  assigneeId: EmptyToUndefined,
  styleTemplateId: EmptyToUndefined,
});
// 状态不经 update 改：流转只走 generate/sendToMoment/syncDistribution 动作（状态机单源在 service）

export const GenerateContentTopicsInputSchema = z.object({
  channel: ContentTaskChannelSchema,
});

export const SendContentToMomentInputSchema = z.object({
  variantIndex: z.number().int().nonnegative().default(0),
  /** 转草稿配图（ContentAsset id，IMAGE）：不传用任务 assetIds 里的图片素材 */
  imageIds: z.array(z.string()).max(9).optional(),
  /** 发表成员（wecomUserid）：不传用派单员工的 wecomUserid，再不传 = 应用可见范围全员 */
  receiverUserids: z.array(z.string()).optional(),
});
export type SendContentToMomentInput = z.infer<typeof SendContentToMomentInputSchema>;

// —— LLM 出参契约（内容物料文案）：手写类型 + .catch() 宽容收敛，同 MomentCopyVariants 模式 ——
// 用 type alias 而非 interface：alias 有隐式索引签名，可直接赋 Prisma Json 字段（output 落库）
export type ContentCopyOutput = {
  variants: string[];
  hashtags: string[];
  /** 配图建议（仅提示文案，AI 不产图；P3 图片合成消费） */
  imageHint?: string;
  /** AI 生成标识（《人工智能生成合成内容标识办法》，沿用 mall 助手 F9 口径；服务端构造，恒 true） */
  aiGenerated: true;
  disclaimer: string;
};

const ContentCopyRawSchema = z.object({
  variants: z
    .array(z.string())
    .transform((items) =>
      items.filter((t) => typeof t === 'string' && t.trim().length > 0).slice(0, 3),
    )
    .catch([]),
  hashtags: z
    .array(z.string())
    .transform((items) =>
      items
        .map((t) => String(t).trim().replace(/^#/, ''))
        .filter(Boolean)
        .slice(0, 10),
    )
    .catch([]),
  imageHint: z
    .string()
    .nullish()
    .transform((v) => v || undefined)
    .catch(undefined),
});

export const AI_CONTENT_DISCLAIMER = '内容由人工智能（AI）生成，仅供参考';

/** 解析失败（非法 JSON / variants 为空）返回 null，调用方置 FAILED 并给可读 failReason */
export function parseContentCopyOutput(data: unknown): ContentCopyOutput | null {
  const r = ContentCopyRawSchema.safeParse(data);
  if (!r.success || r.data.variants.length === 0) return null;
  return { ...r.data, aiGenerated: true, disclaimer: AI_CONTENT_DISCLAIMER };
}

// —— 小红书卡片组产物（P3:CAROUSEL 分化，xhs-cards 管线系统化）——
// 六页面原型（.agents/skills/xhs-cards/references/page-patterns.md 的 JSON 化）：
// 封面钩子 / 左右对比 / 聊天气泡 / 编号清单 / 数字对撞 / 行动卡。
// fields 形状随 prototype（消费方 fillCardsHtml 与 prompt 资产共用本契约）；
// 文本约定：`[[文字]]` = 高亮片段、`\n` 分行、"主文|注脚" 切分注脚（vs 条目）。
export const XHS_CARD_PROTOTYPES = ['cover', 'vs', 'chat', 'list', 'clash', 'lab'] as const;
export type XhsCardPrototype = (typeof XHS_CARD_PROTOTYPES)[number];

export type XhsCardPage = {
  prototype: XhsCardPrototype;
  /** 原型槽位文案（形状随 prototype，消费方 fillCardsHtml 与 prompt 资产共用本契约）；any 以兼容 Prisma Json 入参 */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fields: Record<string, any>;
};

export type ContentCarouselOutput = {
  /** 卡片页（4-7 张；首张建议 cover 封面钩子、末张 lab 行动卡） */
  pages: XhsCardPage[];
  /** 标题候选（1 主推 + 备选，≤20 字含标点） */
  titleOptions: string[];
  /** 笔记正文（≤1000 字，与图内文字互补不重复） */
  body: string;
  /** 话题标签（约 10 个，不带 # 号） */
  hashtags: string[];
  /** 发布说明（首图必须第 1 张、按序上传等） */
  publishNotes: string;
  aiGenerated: true;
  disclaimer: string;
};

const XhsCardPageRawSchema = z.object({
  prototype: z.string(),
  fields: z.record(z.string(), z.unknown()).catch({}),
});

const ContentCarouselRawSchema = z.object({
  pages: z
    .array(XhsCardPageRawSchema)
    .transform((items) =>
      items
        .filter((p) => (XHS_CARD_PROTOTYPES as readonly string[]).includes(p.prototype))
        .slice(0, 7)
        .map((p) => ({ prototype: p.prototype as XhsCardPrototype, fields: p.fields })),
    )
    .catch([]),
  titleOptions: z
    .array(z.string())
    .transform((items) =>
      items
        .map((t) => String(t).trim())
        .filter(Boolean)
        .slice(0, 4),
    )
    .catch([]),
  body: z.string().catch(''),
  hashtags: z
    .array(z.string())
    .transform((items) =>
      items
        .map((t) => String(t).trim().replace(/^#/, ''))
        .filter(Boolean)
        .slice(0, 10),
    )
    .catch([]),
  publishNotes: z.string().catch(''),
});

/** 解析失败 / 页面不足 2 张 / 无标题候选 → null（调用方置 FAILED） */
export function parseContentCarouselOutput(data: unknown): ContentCarouselOutput | null {
  const r = ContentCarouselRawSchema.safeParse(data);
  if (!r.success || r.data.pages.length < 2 || r.data.titleOptions.length === 0) return null;
  return { ...r.data, aiGenerated: true, disclaimer: AI_CONTENT_DISCLAIMER };
}

// —— 风格模板（ContentStyleTemplate，图文一体：视觉主题 + 文案风格）——
// 视觉主题 = admin 渲染层 CSS 主题（xhsCardsTemplate.ts 主题注册表），本枚举是三端共用
// 白名单：api 校验 visualTheme、管理页下拉、任务表单展示 label 都吃这里；CSS 本体只有
// admin 消费，不进 shared（避免打进 api/miniapp bundle）。
export const XhsVisualThemeIdSchema = z.enum(['CLASSIC_BLUE', 'WARM_MAGAZINE', 'DARK_CONTRAST']);
export type XhsVisualThemeId = z.infer<typeof XhsVisualThemeIdSchema>;
export const DEFAULT_VISUAL_THEME: XhsVisualThemeId = 'CLASSIC_BLUE';
export const XHS_VISUAL_THEMES: Record<XhsVisualThemeId, { label: string }> = {
  CLASSIC_BLUE: { label: '经典蓝' },
  WARM_MAGAZINE: { label: '暖调杂志' },
  DARK_CONTRAST: { label: '深色高对比' },
};

/** 非法/缺失主题 → CLASSIC_BLUE（存量任务无快照的渲染兜底） */
export function parseXhsVisualTheme(value: unknown): XhsVisualThemeId {
  return XhsVisualThemeIdSchema.catch(DEFAULT_VISUAL_THEME).parse(value);
}

/** 文案风格六字段（消费端恒有值形状——手写 interface，规避 zod v4 .catch() 使 infer 变 optional 的坑） */
export type ContentStyleTextConfig = {
  /** 语气人设（怎么说话）；空 = 遵循默认文风 */
  tone: string;
  /** 目标受众（说给谁听）；空 = 按任务 brief 默认 */
  audience: string;
  /** 篇幅策略：concise 更短 / standard 默认 / rich 用满密度红线（不突破正文 1000 字平台硬限） */
  lengthPolicy: 'concise' | 'standard' | 'rich';
  /** emoji 密度：none 不用 / low 导航级（默认，与 GUIDE 口径一致）/ medium 每节 1-2 个 */
  emojiDensity: 'none' | 'low' | 'medium';
  /** 结构偏好（卡片论证链/正文组织） */
  structurePreference: string;
  /** 禁用元素（产出中出现即违背模板风格） */
  bannedElements: string[];
};

/** 创建/编辑入参校验（严格：必填项与长度上限在此把关） */
export const ContentStyleTextConfigInputSchema = z.object({
  tone: z.string().min(1, '请填写语气描述').max(300),
  audience: z.string().max(200).optional().default(''),
  lengthPolicy: z.enum(['concise', 'standard', 'rich']).optional().default('standard'),
  emojiDensity: z.enum(['none', 'low', 'medium']).optional().default('low'),
  structurePreference: z.string().max(500).optional().default(''),
  bannedElements: z.array(z.string().min(1).max(50)).max(10).optional().default([]),
});

const ContentStyleTextConfigRawSchema = z.object({
  tone: z
    .string()
    .transform((s) => s.trim().slice(0, 300))
    .catch(''),
  audience: z
    .string()
    .transform((s) => s.trim().slice(0, 200))
    .catch(''),
  lengthPolicy: z.enum(['concise', 'standard', 'rich']).catch('standard'),
  emojiDensity: z.enum(['none', 'low', 'medium']).catch('low'),
  structurePreference: z
    .string()
    .transform((s) => s.trim().slice(0, 500))
    .catch(''),
  bannedElements: z
    .array(z.unknown())
    .transform((items) =>
      items
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 50))
        .slice(0, 10),
    )
    .catch([]),
});

/** 宽容收敛：DB Json / 残缺输入 → 恒有值 textConfig（AgentStyleProfileSchema 同型范式） */
export function parseContentStyleTextConfig(data: unknown): ContentStyleTextConfig {
  return ContentStyleTextConfigRawSchema.parse(data ?? {}) as unknown as ContentStyleTextConfig;
}

/** 生成时快照（ContentTask.styleSnapshot）：模板后续编辑/停用不影响历史任务重渲染与单页重写 */
export type ContentStyleSnapshot = {
  /** null = 未选模板（默认基线）或模板已失效 */
  templateId: string | null;
  templateName: string | null;
  visualTheme: XhsVisualThemeId;
  textConfig: ContentStyleTextConfig;
  /** 快照时间 ISO */
  snapshottedAt: string;
};

const ContentStyleSnapshotRawSchema = z.object({
  templateId: z.string().nullable().catch(null),
  templateName: z.string().nullable().catch(null),
  visualTheme: XhsVisualThemeIdSchema.catch(DEFAULT_VISUAL_THEME),
  textConfig: z.unknown().optional(),
  snapshottedAt: z.string().catch(''),
});

/** 宽容解析快照；非对象输入 → null（存量任务无快照的判据） */
export function parseContentStyleSnapshot(data: unknown): ContentStyleSnapshot | null {
  if (!data || typeof data !== 'object') return null;
  const r = ContentStyleSnapshotRawSchema.safeParse(data);
  if (!r.success) return null;
  return {
    templateId: r.data.templateId,
    templateName: r.data.templateName,
    visualTheme: r.data.visualTheme,
    textConfig: parseContentStyleTextConfig(r.data.textConfig),
    snapshottedAt: r.data.snapshottedAt,
  };
}

export const ContentStyleTemplateStatusSchema = z.enum(['ACTIVE', 'ARCHIVED']);
export type ContentStyleTemplateStatus = z.infer<typeof ContentStyleTemplateStatusSchema>;

export const CreateContentStyleTemplateSchema = z.object({
  name: z.string().min(1, '请填写模板名').max(50),
  slug: EmptyToUndefined, // 仅出厂 seed 寻址用；admin 表单不传
  description: EmptyToUndefined,
  visualTheme: XhsVisualThemeIdSchema,
  textConfig: ContentStyleTextConfigInputSchema,
  previewAssetUrl: EmptyToUndefined, // 相对路径（file-url 白名单按 key 名出口拼 SERVER_URL）
  status: ContentStyleTemplateStatusSchema.optional().default('ACTIVE'),
});

export const UpdateContentStyleTemplateSchema = z.object({
  name: z.string().min(1).max(50).optional(),
  description: EmptyToUndefined,
  visualTheme: XhsVisualThemeIdSchema.optional(),
  textConfig: ContentStyleTextConfigInputSchema.optional(),
  previewAssetUrl: EmptyToUndefined,
  status: ContentStyleTemplateStatusSchema.optional(),
});

export type CreateContentStyleTemplateInput = z.infer<typeof CreateContentStyleTemplateSchema>;
export type UpdateContentStyleTemplateInput = z.infer<typeof UpdateContentStyleTemplateSchema>;
export type CreateContentStyleTemplatePayload = z.input<typeof CreateContentStyleTemplateSchema>;
export type UpdateContentStyleTemplatePayload = z.input<typeof UpdateContentStyleTemplateSchema>;

// —— 选题建议（content_topics，仅私域）：群体级关注点 + 证据引用（vision §9 意图可解释） ——
export interface ContentTopicSuggestion {
  topic: string;
  angle: string;
  /** 证据 = 记忆短 ID（ContactMemory.id 后 6 位，同 formatForPrompt 口径），不落任何个体可识别内容 */
  evidence: string[];
}

const ContentTopicsRawSchema = z.object({
  topics: z
    .array(
      z.object({
        topic: z.string().min(1).catch(''),
        angle: z.string().catch(''),
        evidence: z.array(z.string()).catch([]),
      }),
    )
    .transform((items) =>
      items
        .filter((t) => t.topic.trim().length > 0)
        .slice(0, 5)
        .map((t) => ({ topic: t.topic.trim(), angle: t.angle.trim(), evidence: t.evidence })),
    )
    .catch([]),
});

/** 空记忆 / 解析失败返回空数组（不炸，UI 提示「暂无客户记忆」），同「空记忆不炸」验收 */
export function parseContentTopicsOutput(data: unknown): ContentTopicSuggestion[] {
  const r = ContentTopicsRawSchema.safeParse(data);
  return r.success ? r.data.topics : [];
}

export type ContentTaskChannel = z.infer<typeof ContentTaskChannelSchema>;
export type ContentTaskContentType = z.infer<typeof ContentTaskContentTypeSchema>;
export type ContentTaskStatus = z.infer<typeof ContentTaskStatusSchema>;
export type CreateContentTaskInput = z.infer<typeof CreateContentTaskSchema>;
export type UpdateContentTaskInput = z.infer<typeof UpdateContentTaskSchema>;
export type CreateContentTaskPayload = z.input<typeof CreateContentTaskSchema>;
export type UpdateContentTaskPayload = z.input<typeof UpdateContentTaskSchema>;

// ============================================
// 领域可配置包（Industry Pack）三件套导入 —— PRD D11 / vision §25
// product_kb.md（产品知识 → ENTITY 节点）/ objection_rules.md（异议规则 → POLICY 节点）
// 以 ## 分节：每节首行为标题、其余为正文；persona_prompt.md 整篇写入
// AgentProfile(kf_reception).personaPrompt，不拆分。
// mode：replace = 归档该类型现有节点后全量重建（FDE 以 Markdown 为 SSOT）；
// append = 仅追加。
// ============================================

export const IndustryPackFileTypeSchema = z.enum([
  'product_kb',
  'objection_rules',
  'persona_prompt',
]);
export type IndustryPackFileType = z.infer<typeof IndustryPackFileTypeSchema>;

export const IndustryPackImportModeSchema = z.enum(['replace', 'append']);
export type IndustryPackImportMode = z.infer<typeof IndustryPackImportModeSchema>;

export const ImportIndustryPackSchema = z.object({
  fileType: IndustryPackFileTypeSchema,
  content: z.string().min(1, '内容不能为空').max(400_000),
  mode: IndustryPackImportModeSchema.default('replace'),
});
export type ImportIndustryPackInput = z.infer<typeof ImportIndustryPackSchema>;

export interface IndustryPackImportResult {
  fileType: IndustryPackFileType;
  mode: IndustryPackImportMode;
  /** 解析出的 ## 章节数（含因无正文被跳过的） */
  sectionsParsed: number;
  /** 新建知识节点数（persona_prompt 恒为 0，见 personaUpdated） */
  nodesCreated: number;
  /** replace 模式归档的旧节点数 */
  nodesArchived: number;
  /** 无正文被跳过的章节数 */
  sectionsSkipped: number;
  /** 标题/正文超长被截断的章节数（标题>100 / 正文>5000，与知识库字段上限一致） */
  sectionsTruncated: number;
  /** persona_prompt：AgentProfile(kf_reception).personaPrompt 已写入 */
  personaUpdated: boolean;
  /** 配置了 Embedding 时的建索引统计（未配置时缺省，走纯关键词检索） */
  embedding?: { embedded: number; failed: number };
}

// ============================================
// 专属兑换卡（M4）：0 元一次性兑换权益
// ============================================

export const CouponTemplateStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']);
export const CouponStatusSchema = z.enum(['ISSUED', 'REDEEMED', 'EXPIRED']);

const couponValidDateNullable = z
  .union([z.date(), z.string().min(1)])
  .transform((v) => (v instanceof Date ? v : new Date(v)))
  .refine((d) => !Number.isNaN(d.getTime()), '有效期时间格式不正确')
  .nullable()
  .optional();

export const CreateCouponTemplateSchema = z
  .object({
    name: z.string().min(1, '名称不能为空').max(50),
    /** 绑定商品：REDEEM 必填；STORE_VISIT 兼容可选；MALL_DISCOUNT 可空（适用范围由 applyScopeType/applyScopeIds 决定） */
    productId: z.string().min(1).nullable().optional(),
    /** 券型：REDEEM 兑换卡（存量默认）/ STORE_VISIT 到店券 / MALL_DISCOUNT 商城抵扣券 */
    kind: CouponKindSchema.optional().default('REDEEM'),
    /** 商城抵扣券适用范围：ALL 全场 / CATEGORY 指定分类 / PRODUCT 指定商品 */
    applyScopeType: CouponApplyScopeTypeSchema.optional().default('PRODUCT'),
    applyScopeIds: z.array(z.string().min(1)).max(500).nullable().optional(),
    /** 商城抵扣券使用门槛（分），0 = 无门槛 */
    minOrderFen: z.number().int().min(0, '使用门槛不能为负数').optional().default(0),
    /** 商城抵扣券抵扣面额（分）；>= 商品总额时 0 元免兑 */
    discountFen: z.number().int().min(0, '抵扣金额不能为负数').optional().default(0),
    /** 有效期模式：RELATIVE_DAYS 发放后 N 天 / FIXED_RANGE 固定起止日期 */
    validityType: CouponValidityTypeSchema.optional().default('RELATIVE_DAYS'),
    validStartAt: couponValidDateNullable,
    validEndAt: couponValidDateNullable,
    totalCount: z.number().int().positive('发放上限必须为正整数').nullable().optional(),
    validDays: z.number().int().positive('有效期必须为正整数').optional().default(30),
    /** 到店券：券面展示价（分）与门店应结金额（分） */
    displayPriceFen: z.number().int().min(0).optional().default(0),
    storeSettlementFen: z.number().int().min(0).optional().default(0),
    /** 每人限领数（0 = 不限；到店券默认 1） */
    perUserLimit: z.number().int().min(0).max(1000).optional().default(1),
    /** 可领取/核销门店范围：ALL 全部门店 / LIST 指定门店 */
    storeScopeType: CouponStoreScopeTypeSchema.optional().default('ALL'),
    storeScopeIds: z.array(z.string().min(1)).max(500).nullable().optional(),
    /** 关联测肤到店项目（SkinServiceItem）；null = 不关联，报告页按它预选券模板 */
    serviceItemId: z.string().min(1).nullable().optional(),
    status: CouponTemplateStatusSchema.optional().default('DRAFT'),
    sort: z.number().int().optional().default(0),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'REDEEM' && !value.productId) {
      ctx.addIssue({
        code: 'custom',
        path: ['productId'],
        message: '兑换卡必须绑定商品',
      });
    }
    if (value.kind === 'MALL_DISCOUNT') {
      if (!value.discountFen || value.discountFen <= 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['discountFen'],
          message: '商城抵扣券的抵扣金额必须大于 0',
        });
      }
      if (
        (value.applyScopeType === 'CATEGORY' || value.applyScopeType === 'PRODUCT') &&
        (!value.applyScopeIds || value.applyScopeIds.length === 0)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['applyScopeIds'],
          message:
            value.applyScopeType === 'CATEGORY'
              ? '适用范围为指定分类时至少选择一个分类'
              : '适用范围为指定商品时至少选择一个商品',
        });
      }
    }
    if (value.validityType === 'FIXED_RANGE') {
      if (!value.validStartAt || !value.validEndAt) {
        ctx.addIssue({
          code: 'custom',
          path: ['validEndAt'],
          message: '固定有效期模式必须填写起止时间',
        });
      } else if (value.validStartAt >= value.validEndAt) {
        ctx.addIssue({
          code: 'custom',
          path: ['validEndAt'],
          message: '有效期截止时间必须晚于开始时间',
        });
      }
    }
    if (
      value.storeScopeType === 'LIST' &&
      (!value.storeScopeIds || value.storeScopeIds.length === 0)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['storeScopeIds'],
        message: '门店范围为指定门店时至少选择一家门店',
      });
    }
  });

export const UpdateCouponTemplateSchema = z
  .object({
    name: z.string().min(1, '名称不能为空').max(50).optional(),
    productId: z.string().min(1).nullable().optional(),
    kind: CouponKindSchema.optional(),
    applyScopeType: CouponApplyScopeTypeSchema.optional(),
    applyScopeIds: z.array(z.string().min(1)).max(500).nullable().optional(),
    minOrderFen: z.number().int().min(0).optional(),
    discountFen: z.number().int().min(0).optional(),
    validityType: CouponValidityTypeSchema.optional(),
    validStartAt: couponValidDateNullable,
    validEndAt: couponValidDateNullable,
    totalCount: z.number().int().positive().nullable().optional(),
    validDays: z.number().int().positive().optional(),
    displayPriceFen: z.number().int().min(0).optional(),
    storeSettlementFen: z.number().int().min(0).optional(),
    perUserLimit: z.number().int().min(0).max(1000).optional(),
    storeScopeType: CouponStoreScopeTypeSchema.optional(),
    storeScopeIds: z.array(z.string().min(1)).max(500).nullable().optional(),
    serviceItemId: z.string().min(1).nullable().optional(),
    status: CouponTemplateStatusSchema.optional(),
    sort: z.number().int().optional(),
  })
  .superRefine((value, ctx) => {
    if (
      value.kind === 'MALL_DISCOUNT' &&
      value.discountFen !== undefined &&
      value.discountFen <= 0
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['discountFen'],
        message: '商城抵扣券的抵扣金额必须大于 0',
      });
    }
    if (value.validityType === 'FIXED_RANGE' && value.validStartAt && value.validEndAt) {
      if (value.validStartAt >= value.validEndAt) {
        ctx.addIssue({
          code: 'custom',
          path: ['validEndAt'],
          message: '有效期截止时间必须晚于开始时间',
        });
      }
    }
  });

// ============================================
// 企业员工（销售顾问）
// qrUrl / contactWayConfigId 由服务端 lazy 生成维护，不开放给 create/update
// ============================================

export const CreateEmployeeSchema = z.object({
  name: z.string().min(1, '姓名不能为空').max(50),
  title: z.string().max(50).optional(),
  bio: z.string().max(500).optional(),
  avatar: z.string().optional(),
  skills: z.string().max(200, '技能标签不能超过 200 字').optional(),
  wecomUserid: z.string().min(1, '企微 userid 不能为空').max(64),
  sort: z.number().int().optional().default(0),
  isActive: z.boolean().optional().default(true),
});

export const UpdateEmployeeSchema = z.object({
  name: z.string().min(1).max(50).optional(),
  title: z.string().max(50).nullable().optional(),
  bio: z.string().max(500).nullable().optional(),
  avatar: z.string().nullable().optional(),
  skills: z.string().max(200).nullable().optional(),
  wecomUserid: z.string().min(1).max(64).optional(),
  sort: z.number().int().optional(),
  isActive: z.boolean().optional(),
  /** 承接上限（ACTIVE 分配数），null=不限 */
  maxActiveCustomers: z.number().int().positive().max(100000).nullable().optional(),
  /** 是否接新客：false 仅暂停新分配，存量客户不受影响 */
  acceptingNew: z.boolean().optional(),
});

export type CreateEmployeeInput = z.infer<typeof CreateEmployeeSchema>;
export type UpdateEmployeeInput = z.infer<typeof UpdateEmployeeSchema>;

// ============================================
// 专属顾问分配（advisor-assignment-plan §3.3）
// pluginConfigId 等投递字段由服务端 lazy 生成维护，不开放给 create/update
// ============================================

export const AdvisorSourceSchema = z.enum([
  'STAFF_PAGE',
  'REDEEM',
  'MALL',
  'KF_UPGRADE',
  'USER_ROTATE',
  'ADMIN',
]);
export type AdvisorSource = z.infer<typeof AdvisorSourceSchema>;

/** 小程序可主动声明的场景（USER_ROTATE/ADMIN 由服务端内部使用，不接受客户端传入） */
export const AdvisorPublicSourceSchema = z.enum(['STAFF_PAGE', 'REDEEM', 'MALL', 'KF_UPGRADE']);
export type AdvisorPublicSource = z.infer<typeof AdvisorPublicSourceSchema>;

export const GetAdvisorQuerySchema = z.object({
  source: AdvisorPublicSourceSchema.optional().default('STAFF_PAGE'),
});

/** 「联系我」插件 completemessage 回告（弱信号审计，不作归属依据） */
export const AdvisorPluginResultSchema = z.object({
  errcode: z.number().int(),
  employeeId: z.string().min(1).max(50),
  notifytype: z.number().int().optional(),
});

export type AdvisorPluginResultInput = z.infer<typeof AdvisorPluginResultSchema>;

export const RotateAdvisorSchema = z.object({
  source: AdvisorPublicSourceSchema.optional().default('STAFF_PAGE'),
});
export type RotateAdvisorInput = z.infer<typeof RotateAdvisorSchema>;

/** 管理端：强制改派 / 收回分配 */
export const ReassignAdvisorSchema = z.object({
  subjectType: z.enum(['USER', 'ANON']),
  subjectId: z.string().min(1).max(64),
  employeeId: z.string().min(1).max(50),
});
export type ReassignAdvisorInput = z.infer<typeof ReassignAdvisorSchema>;

export const RevokeAdvisorSchema = z.object({
  assignmentId: z.string().min(1).max(50),
});
export type RevokeAdvisorInput = z.infer<typeof RevokeAdvisorSchema>;

/** 顾问投递形态：PLUGIN=「联系我」插件（点击拉起）/ QR=二维码（长按识别兜底） */
export interface AdvisorDelivery {
  mode: 'PLUGIN' | 'QR';
  /** PLUGIN 模式下的插件 plugid（scene=1 config_id） */
  configId?: string;
  /** QR 模式下的二维码 URL；PLUGIN 模式下也会附带作兜底 */
  qrUrl?: string;
  buttonText: string;
}

/** 小程序「我的专属顾问」视图 */
export interface AdvisorView {
  advisor: {
    id: string;
    name: string;
    title?: string;
    bio?: string;
    avatar?: string;
  } | null;
  assignment: {
    id: string;
    assignedAt: string;
    source: AdvisorSource;
    reason?: string;
    sticky: boolean;
    canRotate: boolean;
    rotateRemaining: number;
  } | null;
  delivery: AdvisorDelivery | null;
}

// 小程序积分兑换（userId 由服务端从 JWT 注入）
export const CreateRedeemSchema = z.object({
  giftId: z.string().min(1, '礼品ID不能为空'),
  addressId: z.string().min(1, '请选择收货地址'),
});

// 管理端手动调分（PointsLedger 唯一事实源，禁止直改余额）
export const AdjustPointsSchema = z.object({
  userId: z.string().min(1, '用户ID不能为空'),
  delta: z
    .number()
    .int()
    .refine((v) => v !== 0, '变动积分不能为 0'),
  reason: z.string().min(1, '调整原因不能为空').max(100),
  idempotencyKey: z.string().optional(),
});

// ============================================
// 公域订单 Schemas（抖音订单导入 / 订单号核销）
// ============================================

/** 小程序核销：输抖音父订单号（抖音 App 订单详情可复制） */
export const RedeemExternalByOrderNoSchema = z.object({
  parentOrderNo: z.string().trim().min(6, '订单号格式不正确').max(64, '订单号过长'),
  /** 物料渠道标识（带参小程序码 scene c= 值，仅空写归因到 Contact.metadata.externalOrders.channel） */
  channel: z.string().trim().max(32).optional(),
});

/** 导入失败行 */
export const ImportFailedRowSchema = z.object({
  row: z.number().int(),
  reason: z.string(),
});

/** Excel 导入报告（admin 展示用） */
export const ExternalOrderImportReportSchema = z.object({
  totalRows: z.number().int(),
  created: z.number().int(),
  duplicateSkipped: z.number().int(), // platform+orderNo 已存在
  invalidSkipped: z.number().int(), // 退款成功/交易关闭
  phoneMaskedCount: z.number().int(), // 脱敏手机号行数（不影响订单号核销）
  failed: z.array(ImportFailedRowSchema),
});

export type ExternalOrderImportReport = z.infer<typeof ExternalOrderImportReportSchema>;

// ============================================
// LiveCode Schemas（企微「联系我」活码）
// ============================================

export const LiveCodeStatusSchema = z.enum(['ACTIVE', 'DISABLED']);

// ============================================
// 欢迎语卡型（活码 welcomeCard / SystemSetting WELCOME_DEFAULT_CARD 共用契约）
// ============================================

/** 加好友欢迎语小程序卡型（单卡 v1；WELCOME_GIFT 指向独立新人礼单元） */
export const WelcomeCardKindSchema = z.enum(['NONE', 'WELCOME_GIFT', 'COUPON', 'PRODUCT', 'SKIN']);
export type WelcomeCardKind = z.infer<typeof WelcomeCardKindSchema>;

/** 卡型展示元数据（admin 列表/表单共用；键宽松：DB JSON 可能含旧值） */
export const WELCOME_CARD_KIND_META: Record<string, { label: string }> = {
  NONE: { label: '纯文本' },
  WELCOME_GIFT: { label: '新人礼卡片（推荐）' },
  COUPON: { label: '券卡（旧单券）' },
  PRODUCT: { label: '商品卡' },
  SKIN: { label: '测肤卡' },
};

/**
 * 欢迎语卡配置：
 * - kind=WELCOME_GIFT 指向新人礼独立单元（welcomeGiftPackId 可空=自动跟随当前启用新人礼）
 * - kind=PRODUCT 必带 productId（保存时校验存在，发放时校验 ACTIVE，下架降级纯文本）
 * - kind=COUPON 必带 couponTemplateId（旧单券模式，仅支持 REDEEM 模板）
 * - title 可选自定义卡片标题
 * - 未配置（活码 welcomeCard=null）= 活码跟随全局默认；全局 setting 缺失 = 纯文本无卡
 */
export const WelcomeCardConfigSchema = z
  .object({
    kind: WelcomeCardKindSchema,
    productId: z.string().optional(),
    couponTemplateId: z.string().optional(),
    welcomeGiftPackId: z.string().optional(),
    title: z.string().max(64, '卡片标题 ≤64 字符').optional(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'PRODUCT' && !v.productId) {
      ctx.addIssue({ code: 'custom', path: ['productId'], message: '商品卡必须选择商品' });
    }
    if (v.kind === 'COUPON' && !v.couponTemplateId) {
      ctx.addIssue({
        code: 'custom',
        path: ['couponTemplateId'],
        message: '券卡必须选择兑换卡模板',
      });
    }
  });
export type WelcomeCardConfig = z.infer<typeof WelcomeCardConfigSchema>;

/**
 * 宽松解析欢迎语卡配置：活码 welcomeCard（JSON 列值）或 SystemSetting 串（JSON 字符串）→ 配置。
 * 未设置 / 坏 JSON / 校验不过一律返回 null（未配置口径：活码跟随全局默认 / 全局默认纯文本无卡），不抛错。
 */
export function parseWelcomeCardConfig(raw: unknown): WelcomeCardConfig | null {
  if (raw == null || raw === '') return null;
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const result = WelcomeCardConfigSchema.safeParse(value);
  return result.success ? result.data : null;
}

// ============================================
// 加好友欢迎语固定文案（welcome_msg 不再调 LLM）
// SystemSetting key：留空/缺失走 DEFAULT_WELCOME_TEXT；模板支持 {{var}} 占位
// ============================================

/** SystemSetting key：加好友欢迎语固定文案模板（与 WELCOME_DEFAULT_CARD 同组，由欢迎语页读写） */
export const WELCOME_MESSAGE_TEXT_KEY = 'WELCOME_MESSAGE_TEXT';
export const WELCOME_MESSAGE_MAX_LENGTH = 2000;
/** 未配置固定文案时的内置默认模板（与迁移回填排除值保持一致） */
export const DEFAULT_WELCOME_TEXT =
  '您好呀～我是您的专属顾问，很高兴认识你！有任何问题随时找我，小程序里还有新人福利等你领取哦～';

/** 欢迎语模板可用变量（后端渲染 / 管理端提示与预览单源） */
export const WELCOME_MESSAGE_VARIABLES = [
  { key: 'nickname', label: '客户称呼', example: '小美' },
  { key: 'skuNames', label: '已购产品（顿号连接）', example: '修护精华、安瓶面霜' },
  { key: 'channel', label: '来源渠道（活码名 / 直接添加）', example: '618 包裹卡' },
  { key: 'isKnown', label: '是否老客户（true/false）', example: 'false' },
  { key: 'benefitProduct', label: '新客福利商品名（有福利卡时）', example: '润透保湿套组' },
] as const;
export type WelcomeMessageVarKey = (typeof WELCOME_MESSAGE_VARIABLES)[number]['key'];

/** {{var}} 占位替换；未知变量替换为空串（欢迎语渲染与管理端预览共用） */
export function renderWelcomeTemplate(
  template: string,
  vars: Partial<Record<WelcomeMessageVarKey, unknown>> | Record<string, unknown>,
): string {
  const map = vars as Record<string, unknown>;
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) =>
    key in map && map[key] != null ? String(map[key]) : '',
  );
}

export const SaveWelcomeMessageSchema = z.object({
  text: z
    .string()
    .max(WELCOME_MESSAGE_MAX_LENGTH, `欢迎语文案 ≤${WELCOME_MESSAGE_MAX_LENGTH} 字符`)
    .nullable(),
});

// ============================================
// 加好友欢迎语场景模板（线上员工个人码 / 线下员工企微名片）
// SystemSetting key WELCOME_SCENE_TEMPLATES：
//   { EMPLOYEE_ONLINE: { text, card }, DIRECT_CARD: { text, card } }
// 逐字段回落：场景模板 → 全局默认（WELCOME_MESSAGE_TEXT / WELCOME_DEFAULT_CARD）
// ============================================

/** SystemSetting key：场景欢迎语模板（group=channel，由「加好友欢迎语」页读写） */
export const WELCOME_SCENE_TEMPLATES_KEY = 'WELCOME_SCENE_TEMPLATES';

/** 欢迎语场景：EMPLOYEE_ONLINE=线上员工个人码(emp_/ap_)；DIRECT_CARD=线下员工企微名片直加；DEFAULT=其余（全局默认） */
export const WelcomeSceneSchema = z.enum(['EMPLOYEE_ONLINE', 'DIRECT_CARD', 'DEFAULT']);
export type WelcomeScene = z.infer<typeof WelcomeSceneSchema>;

/** 可配置模板的场景（DEFAULT 无独立模板，走全局默认） */
export const WELCOME_TEMPLATE_SCENES = ['EMPLOYEE_ONLINE', 'DIRECT_CARD'] as const;
export type WelcomeTemplateScene = (typeof WELCOME_TEMPLATE_SCENES)[number];

/** 场景展示元数据（管理端场景欢迎语区共用） */
export const WELCOME_SCENE_META: Record<
  WelcomeTemplateScene,
  { label: string; description: string }
> = {
  EMPLOYEE_ONLINE: {
    label: '线上 · 员工个人码',
    description: '客户扫员工个人码/顾问插件码加好友，回调 State 为 emp_/ap_，员工归属自动绑定',
  },
  DIRECT_CARD: {
    label: '线下 · 员工企微名片',
    description: '客户线下扫员工企微名片或搜索添加，无 State（或 State 未命中活码）',
  },
};

/** 单场景模板：text 空=跟随全局默认文案；card null=跟随全局默认欢迎礼 */
export const WelcomeSceneTemplateSchema = z.object({
  text: z
    .string()
    .max(WELCOME_MESSAGE_MAX_LENGTH, `欢迎语文案 ≤${WELCOME_MESSAGE_MAX_LENGTH} 字符`)
    .nullable()
    .optional(),
  card: WelcomeCardConfigSchema.nullable().optional(),
});
export type WelcomeSceneTemplate = z.infer<typeof WelcomeSceneTemplateSchema>;

export const WelcomeSceneTemplatesSchema = z.object({
  EMPLOYEE_ONLINE: WelcomeSceneTemplateSchema.optional(),
  DIRECT_CARD: WelcomeSceneTemplateSchema.optional(),
});
export type WelcomeSceneTemplates = z.infer<typeof WelcomeSceneTemplatesSchema>;

export const SaveWelcomeSceneTemplatesSchema = z.object({
  templates: WelcomeSceneTemplatesSchema,
});

/** 宽松解析场景模板（SystemSetting JSON 串 / 对象）→ 仅保留有效场景；坏值/空值一律忽略 */
export function parseWelcomeSceneTemplates(raw: unknown): WelcomeSceneTemplates {
  if (raw == null || raw === '') return {};
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const source = value as Record<string, unknown>;
  const out: WelcomeSceneTemplates = {};
  for (const scene of WELCOME_TEMPLATE_SCENES) {
    const entry = source[scene];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rawText = (entry as { text?: unknown }).text;
    const text = typeof rawText === 'string' ? rawText.trim() : '';
    const card = parseWelcomeCardConfig((entry as { card?: unknown }).card);
    if (!text && !card) continue;
    out[scene] = { text: text || null, card };
  }
  return out;
}

/** 宽松解析已存场景标识（未知/缺失 → DEFAULT） */
export function parseWelcomeScene(raw: unknown): WelcomeScene {
  const result = WelcomeSceneSchema.safeParse(raw);
  return result.success ? result.data : 'DEFAULT';
}

/**
 * 场景识别（按回调 State + 归因命中结果）：
 * - emp_ / ap_（员工个人码 / 顾问插件码）→ EMPLOYEE_ONLINE（前缀即意图归因，码即使停用未命中仍按此场景）
 * - State 为空 → DIRECT_CARD
 * - State 非空：命中 LiveCode / 命中 ca_ 获客链接 → DEFAULT；未命中 → DIRECT_CARD
 */
export function resolveWelcomeScene(
  state: string | null | undefined,
  matchedLiveCode: boolean | null | undefined = false,
  matchedAcquisitionLink: boolean | null | undefined = false,
): WelcomeScene {
  const s = (state ?? '').trim();
  if (s.startsWith('emp_') || s.startsWith('ap_')) return 'EMPLOYEE_ONLINE';
  if (!s) return 'DIRECT_CARD';
  if (matchedLiveCode || matchedAcquisitionLink) return 'DEFAULT';
  return 'DIRECT_CARD';
}

/**
 * 欢迎语模板逐字段回落解析：
 * 场景模板 text / card 各自优先，缺失/null 则回落全局默认；DEFAULT 直接走全局默认。
 */
export function resolveWelcomeTemplate(
  scene: WelcomeScene,
  templates: WelcomeSceneTemplates | null | undefined,
  global: { text?: string | null; card?: WelcomeCardConfig | null },
): { text: string | null; card: WelcomeCardConfig | null } {
  const globalText = global.text?.trim() || null;
  const globalCard = global.card ?? null;
  if (scene === 'DEFAULT') return { text: globalText, card: globalCard };
  const tpl = templates?.[scene];
  if (!tpl) return { text: globalText, card: globalCard };
  return {
    text: tpl.text?.trim() || globalText,
    card: tpl.card ?? globalCard,
  };
}

/** 自动标签归一：兼容 string[]（Select mode="tags" 原始值）与 [{name, tagId?}] 两种入参 */
const AutoTagsSchema = z.preprocess(
  (v) =>
    Array.isArray(v) && v.length > 0 && v.every((item) => typeof item === 'string')
      ? (v as string[]).map((name) => ({ name }))
      : v,
  z.array(z.object({ name: z.string(), tagId: z.string().optional() })),
);

export const CreateLiveCodeSchema = z.object({
  name: z.string().min(1, '名称不能为空').max(50),
  state: z.string().min(1).max(30, 'state 短码 ≤30 字节（企微限制）').optional(),
  contactWayConfigId: z.string().optional(),
  qrUrl: z.string().optional(),
  memberUserids: z.array(z.string()).optional().default([]),
  autoTags: AutoTagsSchema.optional().default([]),
  // 欢迎语卡型：null = 未配置（跟随全局默认 WELCOME_DEFAULT_CARD）；显式配置（含 NONE）覆盖
  welcomeCard: WelcomeCardConfigSchema.nullable().optional(),
});

export const UpdateLiveCodeSchema = z.object({
  name: z.string().min(1).max(50).optional(),
  status: LiveCodeStatusSchema.optional(),
  contactWayConfigId: z.string().nullable().optional(),
  qrUrl: z.string().nullable().optional(),
  memberUserids: z.array(z.string()).optional(),
  autoTags: AutoTagsSchema.optional(),
  welcomeCard: WelcomeCardConfigSchema.nullable().optional(),
});

// ============================================
// Product & Order 类型导出
// ============================================

export type ProductStatus = z.infer<typeof ProductStatusSchema>;
export type BillingCycle = z.infer<typeof BillingCycleSchema>;
export type OrderStatus = z.infer<typeof OrderStatusSchema>;
export type OrderSource = z.infer<typeof OrderSourceSchema>;
export type CreateProductInput = z.infer<typeof CreateProductSchema>;
export type UpdateProductInput = z.infer<typeof UpdateProductSchema>;
export type CreateOrderInput = z.infer<typeof CreateOrderSchema>;
export type CreateMiniappOrderInput = z.infer<typeof CreateMiniappOrderSchema>;
export type ShipOrderInput = z.infer<typeof ShipOrderSchema>;
export type RefundOrderInput = z.infer<typeof RefundOrderSchema>;
export type CreateAddressInput = z.infer<typeof CreateAddressSchema>;
export type UpdateAddressInput = z.infer<typeof UpdateAddressSchema>;
export type LiveCodeStatus = z.infer<typeof LiveCodeStatusSchema>;
export type CreateLiveCodeInput = z.infer<typeof CreateLiveCodeSchema>;
export type UpdateLiveCodeInput = z.infer<typeof UpdateLiveCodeSchema>;
/** 输入形状（default 字段可省略），供 service/router 入参使用 */
export type CreateLiveCodePayload = z.input<typeof CreateLiveCodeSchema>;

// ============================================
// AreaCode Schemas（区域码：扫码打开 H5 落地页就近匹配门店）
// ============================================

export const AreaCodeStatusSchema = z.enum(['ACTIVE', 'DISABLED']);

// code 由服务端生成（ac_ + 8 位 base36），创建时不接受传入；
// storeIds 为区域码所含门店（至少 1 家，须营业中且绑定启用中活码）；
// 无门店成员的码仅系统保留一张默认全局码（全国就近匹配），管理端不可新建/删除
export const CreateAreaCodeSchema = z.object({
  name: z.string().min(1, '名称不能为空').max(50),
  storeIds: z.array(z.string().min(1)).min(1, '请至少选择一家门店').max(2000),
});

export const UpdateAreaCodeSchema = z.object({
  name: z.string().min(1).max(50).optional(),
  storeIds: z.array(z.string().min(1)).min(1, '请至少选择一家门店').max(2000).optional(),
  status: AreaCodeStatusSchema.optional(),
});

export type AreaCodeStatus = z.infer<typeof AreaCodeStatusSchema>;
export type CreateAreaCodeInput = z.infer<typeof CreateAreaCodeSchema>;
export type UpdateAreaCodeInput = z.infer<typeof UpdateAreaCodeSchema>;

// ============================================
// StoreGroupCode Schemas（门店客户群：一店一个企微客户群加入群聊码）
// ============================================

export const StoreGroupCodeStatusSchema = z.enum(['ACTIVE', 'DISABLED']);
export const StoreGroupChatStatusSchema = z.enum(['NORMAL', 'DISMISSED']);

const SEED_CHAT_IDS_MIN = 1;
const SEED_CHAT_IDS_MAX = 5;
const ROOM_BASE_NAME_MAX_CHARS = 40;

/** 种子群：1~5 个不重复的企微客户群 chat_id */
export const SeedChatIdsSchema = z
  .array(z.string().trim().min(1))
  .min(SEED_CHAT_IDS_MIN, `请至少选择 ${SEED_CHAT_IDS_MIN} 个种子群`)
  .max(SEED_CHAT_IDS_MAX, `最多选择 ${SEED_CHAT_IDS_MAX} 个种子群`)
  .refine((ids) => new Set(ids).size === ids.length, { message: '种子群不能重复' });

/** 群名前缀：企微 room_base_name 限制 ≤40 字符（按 Unicode 字符计） */
const RoomBaseNameSchema = z
  .string()
  .trim()
  .min(1, '群名前缀不能为空')
  .refine((s) => Array.from(s).length <= ROOM_BASE_NAME_MAX_CHARS, {
    message: `群名前缀 ≤${ROOM_BASE_NAME_MAX_CHARS} 个字符`,
  });

export const CreateStoreGroupCodeSchema = z.object({
  storeId: z.string().min(1, '请选择门店'),
  name: z.string().trim().min(1).max(50).optional(),
  seedChatIds: SeedChatIdsSchema,
  roomBaseName: RoomBaseNameSchema.optional(),
  roomBaseId: z.number().int().min(1, '起始序号须 ≥ 1').max(100000).optional(),
  remark: z.string().max(200).optional(),
});

export const UpdateStoreGroupCodeSchema = z.object({
  name: z.string().trim().min(1).max(50).optional(),
  seedChatIds: SeedChatIdsSchema.optional(),
  roomBaseName: RoomBaseNameSchema.optional(),
  roomBaseId: z.number().int().min(1, '起始序号须 ≥ 1').max(100000).optional(),
  remark: z.string().max(200).optional(),
  status: StoreGroupCodeStatusSchema.optional(),
});

export type CreateStoreGroupCodeInput = z.infer<typeof CreateStoreGroupCodeSchema>;
export type UpdateStoreGroupCodeInput = z.infer<typeof UpdateStoreGroupCodeSchema>;

// ============================================
// AcquisitionLink Schemas（获客助手获客链接：活动/渠道维度加好友链接）
// ============================================
export const AcquisitionLinkStatusSchema = z.enum(['ACTIVE', 'DELETED']);

/** 企微 link_name ≤30 字符 */
export const ACQUISITION_LINK_NAME_MAX_CHARS = 30;
/** 接待成员 userid 上限（企微 range.user_list ≤500） */
export const ACQUISITION_RANGE_USERS_MAX = 500;
/** 接待部门覆盖人数上限（企微 range 覆盖总人数 ≤500） */
export const ACQUISITION_RANGE_DEPT_COVERAGE_MAX = 500;
/** priority_type=2 优先成员上限（≤1000） */
export const ACQUISITION_PRIORITY_USERS_MAX = 1000;

const AcquisitionLinkNameSchema = z
  .string()
  .trim()
  .min(1, '链接名不能为空')
  .refine((s) => Array.from(s).length <= ACQUISITION_LINK_NAME_MAX_CHARS, {
    message: `链接名 ≤${ACQUISITION_LINK_NAME_MAX_CHARS} 个字符（企微限制）`,
  });

export const CreateAcquisitionLinkSchema = z.object({
  linkName: AcquisitionLinkNameSchema,
  campaignName: z.string().trim().max(100).optional(),
  rangeUserids: z.array(z.string().trim().min(1)).max(ACQUISITION_RANGE_USERS_MAX).default([]),
  rangeDeptIds: z.array(z.number().int().nonnegative()).max(500).default([]),
  skipVerify: z.boolean().default(true),
  markSource: z.boolean().default(true),
  priorityType: z
    .union([z.literal(1), z.literal(2)])
    .nullable()
    .optional(),
  priorityUserids: z.array(z.string().trim().min(1)).max(ACQUISITION_PRIORITY_USERS_MAX).optional(),
});

export const UpdateAcquisitionLinkSchema = z.object({
  linkName: AcquisitionLinkNameSchema.optional(),
  campaignName: z.string().trim().max(100).optional(),
  rangeUserids: z.array(z.string().trim().min(1)).max(ACQUISITION_RANGE_USERS_MAX).optional(),
  rangeDeptIds: z.array(z.number().int().nonnegative()).max(500).optional(),
  skipVerify: z.boolean().optional(),
  markSource: z.boolean().optional(),
  priorityType: z
    .union([z.literal(1), z.literal(2)])
    .nullable()
    .optional(),
  priorityUserids: z.array(z.string().trim().min(1)).max(ACQUISITION_PRIORITY_USERS_MAX).optional(),
});

export type CreateAcquisitionLinkInput = z.infer<typeof CreateAcquisitionLinkSchema>;
export type UpdateAcquisitionLinkInput = z.infer<typeof UpdateAcquisitionLinkSchema>;

// 积分商城类型导出
export type GiftStatus = z.infer<typeof GiftStatusSchema>;
export type PointsReasonCode = z.infer<typeof PointsReasonCodeSchema>;
export type CreateGiftInput = z.infer<typeof CreateGiftSchema>;
export type UpdateGiftInput = z.infer<typeof UpdateGiftSchema>;
export type StoreStatus = z.infer<typeof StoreStatusSchema>;
export type CreateStoreInput = z.infer<typeof CreateStoreSchema>;
export type UpdateStoreInput = z.infer<typeof UpdateStoreSchema>;
export type CreatePosOrderInput = z.infer<typeof CreatePosOrderSchema>;

// 资讯内容类型导出
export type ArticleStatus = z.infer<typeof ArticleStatusSchema>;
export type ArticleAudience = z.infer<typeof ArticleAudienceSchema>;
export type ArticleDisplayType = z.infer<typeof ArticleDisplayTypeSchema>;
export type CreateArticleInput = z.infer<typeof CreateArticleSchema>;
export type UpdateArticleInput = z.infer<typeof UpdateArticleSchema>;
export type KnowledgeNodeType = z.infer<typeof KnowledgeNodeTypeSchema>;
export type KnowledgeNodeStatus = z.infer<typeof KnowledgeNodeStatusSchema>;
export type CreateKnowledgeNodeInput = z.infer<typeof CreateKnowledgeNodeSchema>;
export type UpdateKnowledgeNodeInput = z.infer<typeof UpdateKnowledgeNodeSchema>;
export type CouponTemplateStatus = z.infer<typeof CouponTemplateStatusSchema>;
export type CouponStatus = z.infer<typeof CouponStatusSchema>;
export type CreateCouponTemplateInput = z.infer<typeof CreateCouponTemplateSchema>;
export type UpdateCouponTemplateInput = z.infer<typeof UpdateCouponTemplateSchema>;
export type CreateMembershipLevelInput = z.infer<typeof CreateMembershipLevelSchema>;
export type UpdateMembershipLevelInput = z.infer<typeof UpdateMembershipLevelSchema>;
export type CreateRedeemInput = z.infer<typeof CreateRedeemSchema>;
export type AdjustPointsInput = z.infer<typeof AdjustPointsSchema>;
export type CancelRedeemOrderInput = z.infer<typeof CancelRedeemOrderSchema>;

// ============================================
// 用户服务档案 / 服务台 Schemas（C 端自声明偏好 + 授权设置 + 服务提醒 + 行为埋点）
// 模型真理源：schema.prisma UserServiceProfile / UserServiceReminder
// ============================================

/** C 端自声明偏好（引导问答与档案页编辑共用形状；undefined = 未填，null = 显式清空） */
export const UserServicePreferencesSchema = z.object({
  favorites: z.array(z.string().min(1).max(30)).max(10).optional(),
  taboo: z.array(z.string().min(1).max(30)).max(10).optional(),
  budgetYuan: z.number().int().min(0).max(1_000_000).nullable().optional(),
  cycleDays: z.number().int().min(1).max(365).nullable().optional(),
});
export type UserServicePreferences = z.infer<typeof UserServicePreferencesSchema>;

// ============================================
// 小程序偏好题目配置（管理端可编辑）
// 四题池：key 与 UserServicePreferencesSchema 对齐（favorites/taboo 多选，budgetYuan/cycleDays 单选档位）。
// 存储：SystemSetting key=MINIAPP_PREFERENCE_QUESTIONS（value=JSON 文档字符串，group='rules'）。
// DB 空/损坏 → resolvePreferenceQuestions 回落 DEFAULT_PREFERENCE_QUESTIONS（出厂美妆题集，代码内权威）。
// 用户答案仍按 UserServicePreferencesSchema 校验与存储（Json 列），题目配置只定义「问法」。
// ============================================

export const PREFERENCE_QUESTIONS_SETTING_KEY = 'MINIAPP_PREFERENCE_QUESTIONS';

export const PreferenceQuestionKeySchema = z.enum([
  'favorites',
  'taboo',
  'budgetYuan',
  'cycleDays',
]);
export type PreferenceQuestionKey = z.infer<typeof PreferenceQuestionKeySchema>;

/** 多选题 key（选项词库）；其余为单选档位题 */
export const MULTI_PREFERENCE_KEYS = ['favorites', 'taboo'] as const;

export const PreferenceTierSchema = z.object({
  label: z.string().min(1).max(20),
  /** 档位值；null = 「不想说/不确定」显式占位档 */
  value: z.number().int().nullable(),
});
export type PreferenceTier = z.infer<typeof PreferenceTierSchema>;

export const PreferenceQuestionDefSchema = z
  .object({
    key: PreferenceQuestionKeySchema,
    enabled: z.boolean(),
    title: z.string().min(1).max(50),
    subtitle: z.string().max(100),
    /** 档案页摘要行与 AI 记忆段的展示标签（如「偏好」「口味偏好」） */
    summaryLabel: z.string().min(1).max(10),
    /** 多选题选项（favorites/taboo 必填） */
    options: z.array(z.string().min(1).max(30)).max(20).optional(),
    /** 多选题可勾选上限 */
    maxSelect: z.number().int().min(1).max(10).optional(),
    /** 单选题档位（budgetYuan/cycleDays 必填） */
    tiers: z.array(PreferenceTierSchema).max(10).optional(),
  })
  .superRefine((q, ctx) => {
    const isMulti = (MULTI_PREFERENCE_KEYS as readonly string[]).includes(q.key);
    if (isMulti) {
      if (!q.options || q.options.length < 2) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: '多选题至少 2 个选项' });
      }
      if (q.tiers !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['tiers'], message: '多选题不应配置档位' });
      }
    } else {
      if (!q.tiers || q.tiers.length < 2) {
        ctx.addIssue({ code: 'custom', path: ['tiers'], message: '单选题至少 2 个档位' });
      }
      if (q.options !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: '单选题不应配置选项词库' });
      }
    }
    // 档位值范围与用户答案校验（UserServicePreferencesSchema）对齐，防配置出无法提交的档位
    for (const [i, tier] of (q.tiers ?? []).entries()) {
      if (tier.value === null) continue;
      if (q.key === 'budgetYuan' && (tier.value < 0 || tier.value > 1_000_000)) {
        ctx.addIssue({
          code: 'custom',
          path: ['tiers', i, 'value'],
          message: '预算档位值须在 0-1000000 之间',
        });
      }
      if (q.key === 'cycleDays' && (tier.value < 1 || tier.value > 365)) {
        ctx.addIssue({
          code: 'custom',
          path: ['tiers', i, 'value'],
          message: '周期档位值须在 1-365 天之间',
        });
      }
    }
  });
export type PreferenceQuestionDef = z.infer<typeof PreferenceQuestionDefSchema>;

export const PreferenceQuestionsDocSchema = z
  .object({ questions: z.array(PreferenceQuestionDefSchema).max(4) })
  .superRefine((doc, ctx) => {
    const keys = doc.questions.map((q) => q.key);
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: 'custom', path: ['questions'], message: '题目 key 重复' });
    }
  });
export type PreferenceQuestionsDoc = z.infer<typeof PreferenceQuestionsDocSchema>;

/** 出厂默认题集（美妆行业；DB 未配置/损坏时的兜底，也是管理端「恢复默认」的来源） */
export const DEFAULT_PREFERENCE_QUESTIONS: PreferenceQuestionsDoc = {
  questions: [
    {
      key: 'favorites',
      enabled: true,
      title: '您偏好什么？',
      subtitle: '可多选，美丽俱乐部会优先为您留意相关的好物（最多 10 项）',
      summaryLabel: '偏好',
      options: ['补水保湿', '抗初老', '美白淡斑', '舒缓修护', '控油祛痘', '香氛'],
      maxSelect: 10,
    },
    {
      key: 'taboo',
      enabled: true,
      title: '有什么需要避开的？',
      subtitle: '如成分禁忌、过敏原等，美丽俱乐部会严格为您把关（最多 10 项）',
      summaryLabel: '禁忌',
      options: ['酒精', '香精', '激素', '色素', '羊毛脂', '暂无'],
      maxSelect: 10,
    },
    {
      key: 'budgetYuan',
      enabled: true,
      title: '单次预算大概多少？',
      subtitle: '只影响推荐档位，不会限制您的选择',
      summaryLabel: '预算',
      tiers: [
        { label: '100 元内', value: 100 },
        { label: '100-300 元', value: 300 },
        { label: '300-600 元', value: 600 },
        { label: '600 元以上', value: 1200 },
        { label: '不想说', value: null },
      ],
    },
    {
      key: 'cycleDays',
      enabled: true,
      title: '一套产品大概用多久？',
      subtitle: '用于到期前提醒您（可在「服务动态」收到空瓶提醒）',
      // 与历史渲染文案逐字兼容（renderPreferences 旧行：`- 使用/回购周期：约 N 天`）
      summaryLabel: '使用/回购周期',
      tiers: [
        { label: '约半个月', value: 15 },
        { label: '约 1 个月', value: 30 },
        { label: '约 2 个月', value: 60 },
        { label: '约 3 个月', value: 90 },
        { label: '不确定', value: null },
      ],
    },
  ],
};

/**
 * 解析存储的题目配置 → 完整四题数组。
 * DB 空/解析失败 → 出厂默认（全启用，DEFAULT 顺序）；配置合法但缺题 → 补默认定义且 enabled=false（管理员未启用），追加末尾。
 * 配置合法时保留管理端配置的题目顺序（引导页/档案页按返回顺序渲染）。
 */
export function resolvePreferenceQuestions(raw: unknown): PreferenceQuestionDef[] {
  const parsed = PreferenceQuestionsDocSchema.safeParse(raw);
  if (!parsed.success) {
    return DEFAULT_PREFERENCE_QUESTIONS.questions.map((d) => ({ ...d }));
  }
  const configuredKeys = new Set(parsed.data.questions.map((q) => q.key));
  const missing = DEFAULT_PREFERENCE_QUESTIONS.questions
    .filter((d) => !configuredKeys.has(d.key))
    .map((d) => ({ ...d, enabled: false }));
  return [...parsed.data.questions, ...missing];
}

/** 简化授权设置（红线 3 简化版；ContactWindow 值域与 schema.prisma 枚举对齐） */
export const ContactWindowSchema = z.enum(['ANYTIME', 'MORNING', 'AFTERNOON', 'EVENING']);
export type ContactWindow = z.infer<typeof ContactWindowSchema>;

export const UpdateServiceSettingsSchema = z.object({
  aiPersonalization: z.boolean().optional(),
  contactWindow: ContactWindowSchema.optional(),
});
export type UpdateServiceSettingsInput = z.infer<typeof UpdateServiceSettingsSchema>;

/** C 端行为埋点上报（type 白名单 = EVENT_CATALOG behavior.*，source 服务端强制 miniapp） */
export const TrackEventSchema = z.object({
  type: z.string().min(1).max(64),
  payload: z.unknown().optional(),
});
export type TrackEventInput = z.infer<typeof TrackEventSchema>;

export const MarkRemindersReadSchema = z
  .object({
    ids: z.array(z.string()).max(100).optional(),
    all: z.boolean().optional(),
  })
  .refine((v) => v.all === true || (v.ids?.length ?? 0) > 0, {
    message: '需提供 ids 或 all=true',
  });
export type MarkRemindersReadInput = z.infer<typeof MarkRemindersReadSchema>;

/** 服务提醒读模型（C 端仅见 title/body/time/read，不暴露 confidence/lineage/来源细分） */
export const UserServiceReminderDtoSchema = z.object({
  id: z.string(),
  type: z.string(),
  title: z.string(),
  body: z.string(),
  linkPath: z.string().nullable().optional(),
  occurredAt: z.coerce.date(),
  readAt: z.coerce.date().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type UserServiceReminderDto = z.infer<typeof UserServiceReminderDtoSchema>;

// ============================================
// Copilot / SendEvent Schemas（侧边栏 AI 生成 + 发送流水）
// ============================================

export const IntentCategorySchema = z.enum([
  'USAGE_CONSULTATION',
  'OBJECTION_PRICE',
  'SAFETY_CONCERN',
  'COMPLAINT',
  'GENERAL',
]);

export const CopilotStrategySchema = z.enum(['A_RATIONAL', 'B_EMOTIONAL', 'C_UPSELL']);

export const CreateSendEventSchema = z.object({
  externalUserId: z.string().min(1, '客户 ID 不能为空'),
  generationId: z.string().optional(),
  strategy: CopilotStrategySchema.optional(),
  msgType: z.enum(['text', 'miniprogram']),
  adopted: z.boolean().optional().default(true),
  contentSnapshot: z.string().optional(),
});

export type IntentCategory = z.infer<typeof IntentCategorySchema>;
export type CopilotStrategy = z.infer<typeof CopilotStrategySchema>;
export type CreateSendEventInput = z.infer<typeof CreateSendEventSchema>;

// ============================================
// CopilotTask Schemas（销售任务引擎，F7 泛化：
// 系统事件/admin 手建 → 派给归属销售 → 侧边栏跟进，P1 红线内人工发送）
// 枚举值与 schema.prisma 的 CopilotTaskType/CopilotTaskSourceType/CopilotTaskStatus 对齐
// ============================================

export const CopilotTaskTypeSchema = z.enum([
  'REPURCHASE',
  'FOLLOW_UP',
  'ESCALATION',
  'RECEPTION_PREP',
  'AFTERSALE_VISIT',
  'RECEIVE_PENDING',
  'RECEIVE_AUTO_SOON',
  'RECEIPT_ABNORMAL',
  'RETURN_VISIT',
  'RETURN_ESCALATION',
  'STOCK_WARNING',
  'STOCK_MIXED_CHECK',
  'STAFF_FOLLOW_UP',
]);

export const CopilotTaskSourceTypeSchema = z.enum([
  'ORDER',
  'ADMIN_MANUAL',
  'KF_ESCALATION',
  'AGENT_TRIGGER',
  'ITEMCODE_EVENT',
  'MALL_EVENT',
  'STAFF_MANUAL',
]);

export const CopilotTaskStatusSchema = z.enum([
  'PENDING',
  'DONE',
  'DISMISSED',
  'EXPIRED',
  'CLOSED',
]);

/** 任务类型展示元数据（三端共用：sidebar 卡片标题 / admin 列与表单 / 员工端） */
export const COPILOT_TASK_TYPE_META: Record<string, { label: string }> = {
  REPURCHASE: { label: '复购跟进' },
  FOLLOW_UP: { label: '跟进提醒' },
  ESCALATION: { label: '转接交接' },
  RECEPTION_PREP: { label: '接待准备' },
  AFTERSALE_VISIT: { label: '售后回访' },
  RECEIVE_PENDING: { label: '待收货' },
  RECEIVE_AUTO_SOON: { label: '即将自动收货' },
  RECEIPT_ABNORMAL: { label: '异常单待处理' },
  RETURN_VISIT: { label: '退货回访' },
  RETURN_ESCALATION: { label: '退回上级' },
  STOCK_WARNING: { label: '库存预警' },
  STOCK_MIXED_CHECK: { label: '窜货核查' },
  STAFF_FOLLOW_UP: { label: '员工端跟进' },
  NEW_CUSTOMER_VISIT: { label: '新客回访' },
  REPURCHASE_REMIND: { label: '复购提醒' },
  PERFORMANCE_VISIT: { label: '业绩回访' },
  PERFORMANCE_DEADLINE: { label: '业绩登记到期' },
  SKIN_TEST_VISIT: { label: '测肤回访' },
  SHIPMENT_FOLLOWUP: { label: '发货后跟进' },
};

/** 触发源展示元数据（admin 列表「来源」列） */
export const COPILOT_TASK_SOURCE_META: Record<string, { label: string }> = {
  ORDER: { label: '订单发货' },
  ADMIN_MANUAL: { label: '手动创建' },
  KF_ESCALATION: { label: 'AI 客服升级' },
  AGENT_TRIGGER: { label: '定时触发器' },
  ITEMCODE_EVENT: { label: '一物一码事件' },
  MALL_EVENT: { label: '商城事件' },
  STAFF_MANUAL: { label: '员工端手建' },
};

/** AI 转人工路由分类 → 展示标签（升级通知 title 与侧边栏交接卡共用；键宽松：payload 来自 DB JSON 可能含旧值） */
export const KF_TARGET_REASON_LABELS: Record<string, string> = {
  OWNER: '专属顾问',
  SKILLS: '技能专员',
  DEFAULT: '客服',
  SERVICER: '在线客服',
  POOL: '待接入池',
};

/**
 * admin 手建任务入参（派单一律从 Contact.owner 解析，不直传 assignee）。
 * 任务类型刻意收窄到三个存量类型 + 员工端子集：员工端任务由规则引擎/员工端点/admin 下发生成。
 * M5-T：放开 surface=STAFFAPP（总部后台给门店/区域/个人下发员工端任务），
 * WECOM_SIDEBAR 语义保持不变（contactId 必填、走 Contact.owner 派单）。
 */
export const CreateCopilotTaskSchema = z
  .object({
    /** 展示面：缺省 WECOM_SIDEBAR（存量语义）；STAFFAPP = 下发员工端任务 */
    surface: StaffTaskSurfaceSchema.default('WECOM_SIDEBAR'),
    // WECOM_SIDEBAR 必填（refine 强制）；STAFFAPP 任务挂员工/范围，不需要企微联系人
    contactId: z.string().min(1, 'contactId 不能为空').optional(),
    taskType: z.enum(['REPURCHASE', 'FOLLOW_UP', 'ESCALATION', ...STAFF_TASK_TYPES]),
    title: z.string().min(1, '任务标题不能为空').max(100),
    triggerAt: z.coerce.date().optional(), // 留空 = 立即到期
    note: z.string().max(2000).nullable().optional(),
    // STAFFAPP 派发范围（全部可选；目标与范围合法性在服务端校验/解析）
    staffAccountId: z.string().max(191).optional(),
    beauticianExternalId: z.number().int().optional(),
    storeId: z.string().max(191).optional(),
    dealerExternalId: z.number().int().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.surface !== 'STAFFAPP' && !val.contactId) {
      ctx.addIssue({
        code: 'custom',
        path: ['contactId'],
        message: '企微侧栏任务必须指定 contactId',
      });
    }
    if (val.surface === 'STAFFAPP') {
      const allowed = STAFF_ROLE_TASK_MATRIX.HQ.creatableTaskTypes;
      if (!allowed.includes(val.taskType as StaffTaskType)) {
        ctx.addIssue({
          code: 'custom',
          path: ['taskType'],
          message: `员工端任务仅支持手动创建：${allowed.join(' / ')}`,
        });
      }
    }
  });

export type CopilotTaskType = z.infer<typeof CopilotTaskTypeSchema>;
export type CopilotTaskSourceType = z.infer<typeof CopilotTaskSourceTypeSchema>;
export type CopilotTaskStatus = z.infer<typeof CopilotTaskStatusSchema>;
export type CreateCopilotTaskInput = z.infer<typeof CreateCopilotTaskSchema>;

// ============================================
// LlmConfig Schemas（LLM 接入实体：apiUrl/apiKey/model 三件套，供 AI 场景选择）
// ============================================

export const CreateLlmConfigSchema = z.object({
  name: z.string().min(1, '名称不能为空').max(50),
  apiUrl: z.string().url('须为合法 URL').max(500),
  apiKey: z.string().min(1, 'API Key 不能为空').max(200),
  model: z.string().min(1, '模型名不能为空').max(100),
  enabled: z.boolean().optional().default(true),
  remark: z.string().max(500).nullable().optional(),
  inputPricePer1M: z.number().min(0, '单价不能为负').max(10000, '单价过大').nullable().optional(),
  outputPricePer1M: z.number().min(0, '单价不能为负').max(10000, '单价过大').nullable().optional(),
});

// 编辑时 apiKey 留空 = 不修改（空串/null 预处理为 undefined，跳过更新）
export const UpdateLlmConfigSchema = CreateLlmConfigSchema.partial().extend({
  apiKey: z.preprocess(
    (v) => (v === '' || v == null ? undefined : v),
    z.string().min(1, 'API Key 不能为空').max(200).optional(),
  ),
});

export type CreateLlmConfigInput = z.infer<typeof CreateLlmConfigSchema>;
export type UpdateLlmConfigInput = z.infer<typeof UpdateLlmConfigSchema>;
/** 输入形状（default 字段可省略），供 service/router 入参使用 */
export type CreateLlmConfigPayload = z.input<typeof CreateLlmConfigSchema>;

// LLM 调用流水枚举（值域对齐 schema.prisma enum LlmCallStatus / LlmCallType；
// 本文件为消费源，enums.ts 为 enum-sync 生成产物仅作参考）
export const LlmCallStatusSchema = z.enum(['SUCCESS', 'ERROR', 'TIMEOUT', 'ABORTED', 'DEGRADED']);
export const LlmCallTypeSchema = z.enum([
  'CHAT',
  'CHAT_JSON',
  'CHAT_WITH_TOOLS',
  'CHAT_STREAM',
  'AGENT_LOOP',
  'EMBEDDING',
  'ASR',
]);
export type LlmCallStatus = z.infer<typeof LlmCallStatusSchema>;
export type LlmCallType = z.infer<typeof LlmCallTypeSchema>;

// ============================================
// AgentProfile Schemas（统一 AI 配置中心：场景级 AI 身份）
// 基础设施（LLM_API_URL/KEY/MODEL）在平台参数页；此处只管场景人设；
// llmConfigId 关联 LLM 接入实体（空 = 用全局平台参数）
// ============================================

// 场景即消费方：kf_reception（微信客服接待）/ kf_intent（微信客服前置意图分类）/
// kf_handoff（客服升级转接交接摘要）/
// welcome_msg（加好友欢迎语）/
// copilot_copy（企微侧边栏话术生成：3 策略 + 复购跟进）/ contact_tags（用户画像标签萃取，已被 customer_profile 取代，枚举保留防既有行校验不一致）/
// moment_post（朋友圈文案生成）/ boss_insight（管理后台经营洞察助手，消费业务工具查询）/
// customer_profile（客户画像段落生成：随行为自动更新的自然语言记忆）/ kf_query_fix（客服检索查询改写）
export const AgentProfileSceneKeySchema = z.enum([
  'kf_reception',
  'kf_intent',
  'kf_handoff',
  'welcome_msg',
  'copilot_copy',
  'contact_tags',
  'moment_post',
  'boss_insight',
  'customer_profile',
  'kf_query_fix',
  'mall_assistant', // 商城导购助手（小程序被动接待，PRD N3② 措辞修订后纳入全自动白名单）
  'style_analysis', // 语气风格提炼（管理端消费：从导入的历史聊天记录提炼商家语气画像，产出写 kf_reception.styleProfile）
  'content_copy', // 内容物料文案生成（F10 P2 管理端消费：文案/脚本/话题标签，产出仍由运营手动分发）
  'content_topics', // 记忆驱动选题（F10 P2 管理端消费：聚合 ContactMemory 产出群体级关注点，仅私域通道）
  'content_carousel', // 小红书卡片组生成（F10 P3 管理端消费：六原型结构化文案，渲染合成在 admin 前端）
  'customer_segment', // 自然语言客户分群编译（F11 管理端消费：NL→筛选 DSL，LLM 只产配置不执行）
  'marketing_decision', // 营销策略 AI 决策（F13 事件触发：判断该主体此刻是否值得发放，fail-closed 只产建议不触达）
  'knowledge_extract', // 知识文档提炼（F5.1 管理端消费：上传文档分段后逐段提炼 ENTITY/POLICY/RECO 条目，confidence 定 ACTIVE/DRAFT）
  'staff_chat', // 员工端助手（小芬）：staffapp 对话问数，只读工具查一物一码（拆分方案 §4.5 STAFFAPP 渠道）
  'staff_today', // 员工端早报：今天先做哪三件、为什么（拆分方案 §4.5 / D1 /today）
  'staff_script', // 员工端回访话术（拆分方案 §4.5 / D1 /tasks/:id/script）
  'staff_info_digest', // 资讯 AI 总结（M5-N2：三要点 + takeaway 懒生成，articles.aiSummary 缓存）
  'staff_content_remix', // 员工端一键成稿（M5-M2：营销内容改写成三平台成稿，过违禁词+缓存）
  'staff_performance_draft', // 员工端口述业绩草稿（M4-C：口述文本→业绩登记草稿，只出草稿不落库）
  'skin_photo_vision', // 肤质照片评估（软测肤，VLM + 问卷；定制方案 §7.3，管线移植自开颜）
  'device_report_vision', // 测肤仪报告识别（A-P3 仪器报告拍照导入，VLM；场景先登记，消费方在 staffapp 侧）
  'staff_daily_report', // 员工端晚间日报（M4-B：触发器按店长/经销商逐人生成，建议动作段模型生成，故障退模板）
  'kf_media_vision', // KF 入站图片理解（媒体管线 L3：qwen3-vl-plus 定向描述，docs/dev/kf-media-handling-plan.md §5.5）
]);

/**
 * LLM 调用场景键中文标签单源（Admin 各页共用，替代各页手写 map——漂移即本 bug 根因）。
 * 新增场景必须在此补标签（Record 类型强制齐全）；含 EMBEDDING 特例 knowledge_embedding
 * （向量化埋点，无 AgentProfile 配置面，调优入口在平台参数 AI 组）。
 */
export const LlmSceneKeyLabels: Record<AgentProfileSceneKey | 'knowledge_embedding', string> = {
  kf_reception: '客服接待（微信客服）',
  kf_intent: '客服意图分类（微信客服）',
  kf_handoff: '客服转接交接摘要（微信客服）',
  welcome_msg: '加好友欢迎语',
  copilot_copy: '侧边栏话术生成',
  contact_tags: '用户画像标签（已废弃）',
  moment_post: '朋友圈文案',
  boss_insight: '经营洞察助手',
  customer_profile: '客户画像',
  kf_query_fix: '客服检索查询改写',
  mall_assistant: '商城导购助手',
  staff_chat: '员工端助手（小芬）',
  staff_today: '员工端早报',
  staff_script: '员工端回访话术',
  staff_info_digest: '资讯AI总结',
  staff_content_remix: '员工端一键成稿',
  staff_performance_draft: '业绩口述草稿',
  style_analysis: '语气风格提炼',
  content_copy: '内容物料文案生成',
  content_topics: '记忆驱动选题',
  content_carousel: '小红书卡片组生成',
  customer_segment: '客户分群编译',
  marketing_decision: '营销策略 AI 决策',
  knowledge_extract: '知识文档提炼',
  knowledge_embedding: '知识库向量化',
  skin_photo_vision: '肤质照片评估（软测肤）',
  device_report_vision: '测肤仪报告识别',
  staff_daily_report: '员工端晚间日报',
  kf_media_vision: '客服图片理解（微信客服）',
};

/** 工具白名单（工具循环场景消费：boss_insight / kf_reception）；null = 不限（注册表全量，存量行为） */
export const AgentToolsConfigSchema = z.object({
  allow: z.array(z.string().regex(/^[a-z][a-z0-9_]{2,63}$/)).max(32),
});
export type AgentToolsConfig = z.infer<typeof AgentToolsConfigSchema>;

/** 工具循环预算覆盖（消费端另有场景 clamp 上限，配置只能收紧不能放大） */
export const AgentLoopParamsSchema = z.object({
  maxTurns: z.number().int().min(1).max(10).optional(),
  totalTimeoutMs: z.number().int().min(5000).max(300_000).optional(),
  turnTimeoutMs: z.number().int().min(3000).max(60_000).optional(),
});
export type AgentLoopParams = z.infer<typeof AgentLoopParamsSchema>;

// ============================================
// 客户分群筛选 DSL（PRD F11）—— NL 编译产物（customer_segment 场景），
// 执行器 segment-query.service 单源消费。V1：AND 语义平面条件数组，
// 无 OR/嵌套；同 type 至多 1 条（superRefine）。
// 维度白名单与数据源限制（年龄无数据源/抖音仅核销子集）在编译 prompt 与本 schema 双写。
// ============================================

/** tag 来源过滤（对齐 Contact.tags 的 source 值域）；缺省 = 不限来源 */
export const SegmentTagSourceSchema = z.enum(['CHANNEL', 'LIVECODE', 'BEHAVIOR', 'MANUAL']);
export type SegmentTagSource = z.infer<typeof SegmentTagSourceSchema>;

/** 订单来源（对齐 OrderSource enum）；purchase 条件可叠加来源过滤 */
export const SEGMENT_ORDER_SOURCES = [
  'KF_SESSION',
  'MINIAPP',
  'ADMIN_MANUAL',
  'POINTS_REDEEM',
  'COUPON_REDEEM',
  'STORE',
  'STORE_COUPON',
] as const;
export const SegmentOrderSourceSchema = z.enum(SEGMENT_ORDER_SOURCES);
export type SegmentOrderSource = z.infer<typeof SegmentOrderSourceSchema>;

/** 日期时间字符串（ISO 可解析；存 Json 列，不落 Date 对象） */
const SegmentDateStringSchema = z
  .string()
  .min(1)
  .max(40)
  .refine((s) => !Number.isNaN(Date.parse(s)), { message: '非法日期时间' });

/** V2 条件组树约束（执行器与 builder 共用） */
export const SEGMENT_SPEC_VERSION = 2 as const;
export const SEGMENT_MAX_CONDITIONS = 30;
export const SEGMENT_MAX_GROUP_CHILDREN = 10;
export const SEGMENT_MAX_GROUP_DEPTH = 3;

export const SegmentConditionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('keyword'),
    keyword: z.string().min(1).max(50), // 昵称/手机号/unionid/openid ILIKE（含归并 User 侧）
  }),
  z.object({
    type: z.literal('tag'),
    names: z.array(z.string().min(1).max(30)).min(1).max(10),
    match: z.enum(['any', 'all']).default('any'),
    sources: z.array(SegmentTagSourceSchema).min(1).max(4).optional(), // 空数组拒绝：执行器 Prisma.join([]) 会产出非法 SQL
  }),
  z.object({
    type: z.literal('purchase'),
    productKeyword: z.string().min(1).max(50).optional(), // Product.name ILIKE（按订单明细匹配，旧单回退冗余 productId）
    category: z.string().min(1).max(50).optional(), // Product.category / ProductCategory.name ILIKE
    withinDays: z.number().int().min(1).max(365).optional(), // 近 N 天已支付（paid_at 口径）
    minCount: z.number().int().min(1).max(99).default(1),
    maxCount: z.number().int().min(1).max(99).optional(), // 至多 N 单（新客/首购语义）；exclude=true 时该组合被 superRefine 拒绝
    minOrderFen: z.number().int().min(0).optional(), // 单笔金额下限（高客单语义，与 paidAmount 累计口径区分）
    exclude: z.boolean().default(false), // true = 未购买过（NOT EXISTS）
    orderSources: z.array(SegmentOrderSourceSchema).min(1).max(7).optional(), // 订单来源过滤
    storeIds: z.array(z.string().min(1)).min(1).max(50).optional(), // 下单/成交归属门店过滤
  }),
  z.object({
    type: z.literal('paidAmount'),
    minFen: z.number().int().min(0).optional(),
    maxFen: z.number().int().min(0).optional(),
  }),
  z.object({
    type: z.literal('lastActiveWithin'),
    days: z.number().int().min(1).max(365),
    negate: z.boolean().default(false), // true = 超过 N 天未活跃（沉默客户）
  }),
  z.object({
    type: z.literal('gender'),
    value: z.enum(['MALE', 'FEMALE', 'UNKNOWN']), // 映射企微 1/2/0
  }),
  z.object({
    type: z.literal('pointsBalance'),
    min: z.number().int().min(0).optional(),
    max: z.number().int().min(0).optional(),
  }),
  z.object({
    type: z.literal('totalPaidFen'),
    min: z.number().int().min(0).optional(),
    max: z.number().int().min(0).optional(),
  }),
  z.object({
    type: z.literal('intentLevel'),
    values: z
      .array(z.enum(['UNKNOWN', 'LOW', 'MEDIUM', 'HIGH', 'CLOSING']))
      .min(1)
      .max(5),
  }),
  z.object({
    type: z.literal('ownerEmployeeId'),
    employeeId: z.string().min(1),
  }),
  z.object({
    type: z.literal('mergeStatus'),
    // USER_ONLY 无 externalUserId 群发不可达，枚举层直接排除
    values: z
      .array(z.enum(['MERGED', 'CONTACT_ONLY']))
      .min(1)
      .max(2),
  }),
  // —— V2 builder 新增维度（均以 Contact 为主体现，经由 c.user_id / u.id 关联）——
  z.object({
    type: z.literal('storeBinding'),
    // 门店/美容师绑定（ChannelBinding ACTIVE，按归并后 userId 关联）；bound=false = 无匹配的有效绑定
    bound: z.boolean().default(true),
    storeIds: z.array(z.string().min(1)).min(1).max(50).optional(),
    staffIds: z.array(z.string().min(1)).min(1).max(50).optional(),
  }),
  z.object({
    type: z.literal('utm'),
    field: z.enum(['source', 'medium', 'campaign', 'content']),
    values: z.array(z.string().min(1).max(100)).min(1).max(20),
  }),
  z.object({
    type: z.literal('createdAt'),
    from: SegmentDateStringSchema.optional(), // 建档/注册时间下限（含）
    to: SegmentDateStringSchema.optional(), // 建档/注册时间上限（含）
  }),
  z.object({
    type: z.literal('coupon'),
    state: z.enum(['HELD', 'UNUSED', 'REDEEMED']).default('HELD'), // 持有过 / 当前未使用 / 已核销
    templateIds: z.array(z.string().min(1)).min(1).max(50).optional(),
    withinDays: z.number().int().min(1).max(365).optional(), // 持券(created_at)或核销(redeemed_at)近 N 天
  }),
  z.object({
    type: z.literal('memberLevel'),
    levelIds: z.array(z.string().min(1)).min(1).max(50), // User.levelId（已归并小程序账号）
  }),
]);
export type SegmentCondition = z.infer<typeof SegmentConditionSchema>;

/** 单条件形状不变式（V1/V2 共用；V1 额外约束同 type 至多 1 条） */
function validateSegmentConditionInvariants(
  c: SegmentCondition,
  issue: (message: string) => void,
): void {
  if (c.type === 'purchase' && c.exclude && c.maxCount !== undefined) {
    issue('purchase 条件 exclude=true 时 maxCount 无意义（未购买者无单数可言），请去掉 maxCount');
  }
  if (c.type === 'purchase' && c.maxCount !== undefined && c.minCount > c.maxCount) {
    issue('purchase 条件 minCount 不能大于 maxCount');
  }
  if (c.type === 'paidAmount' && c.minFen === undefined && c.maxFen === undefined) {
    issue('paidAmount 条件至少指定 minFen/maxFen 其一');
  }
  if (
    (c.type === 'pointsBalance' || c.type === 'totalPaidFen') &&
    c.min === undefined &&
    c.max === undefined
  ) {
    issue(`${c.type} 条件至少指定 min/max 其一`);
  }
  if (c.type === 'createdAt' && c.from === undefined && c.to === undefined) {
    issue('createdAt 条件至少指定 from/to 其一');
  }
  if (c.type === 'createdAt' && c.from !== undefined && c.to !== undefined) {
    if (Date.parse(c.from) > Date.parse(c.to)) issue('createdAt 条件 from 不能晚于 to');
  }
  if (
    c.type === 'paidAmount' &&
    c.minFen !== undefined &&
    c.maxFen !== undefined &&
    c.minFen > c.maxFen
  ) {
    issue('paidAmount 条件 minFen 不能大于 maxFen');
  }
  if (
    (c.type === 'pointsBalance' || c.type === 'totalPaidFen') &&
    c.min !== undefined &&
    c.max !== undefined &&
    c.min > c.max
  ) {
    issue(`${c.type} 条件 min 不能大于 max`);
  }
}

/** V1 遗留 DSL：AND 平面条件数组（1–8 条、同 type 至多 1 条）；已落库旧 filterSpec 原样兼容 */
export const CustomerSegmentLegacySpecSchema = z
  .object({ conditions: z.array(SegmentConditionSchema).min(1).max(8) })
  .superRefine((spec, ctx) => {
    const issue = (message: string) =>
      ctx.addIssue({ code: 'custom', message, path: ['conditions'] });
    // 不变式：同 type 至多 1 条（AND 平面语义，多值用条件自身的数组字段表达）
    const seen = new Set<string>();
    for (const c of spec.conditions) {
      if (seen.has(c.type)) issue(`${c.type} 条件至多出现 1 次`);
      seen.add(c.type);
    }
    for (const c of spec.conditions) validateSegmentConditionInvariants(c, issue);
  });
export type CustomerSegmentSpecLegacy = z.infer<typeof CustomerSegmentLegacySpecSchema>;

/** V2 条件组：AND/OR 组合，可嵌套（≤3 层、总条件 ≤30、单组子项 ≤10） */
export interface SegmentRuleGroup {
  combinator: 'AND' | 'OR';
  children: SegmentRuleNode[];
}
export type SegmentRuleNode = SegmentCondition | SegmentRuleGroup;

export const SegmentRuleNodeSchema: z.ZodType<SegmentRuleNode> = z.lazy(() =>
  z.union([SegmentConditionSchema, SegmentRuleGroupSchema]),
);
export const SegmentRuleGroupSchema: z.ZodType<SegmentRuleGroup> = z.lazy(() =>
  z.object({
    combinator: z.enum(['AND', 'OR']),
    children: z.array(SegmentRuleNodeSchema).min(1).max(SEGMENT_MAX_GROUP_CHILDREN),
  }),
) as unknown as z.ZodType<SegmentRuleGroup>;

export const CustomerSegmentSpecV2Schema = z
  .object({
    version: z.literal(SEGMENT_SPEC_VERSION),
    root: SegmentRuleGroupSchema,
  })
  .superRefine((spec, ctx) => {
    const issue = (message: string, path: (string | number)[] = []) =>
      ctx.addIssue({ code: 'custom', message, path });
    let conditionCount = 0;
    const walk = (node: SegmentRuleNode, depth: number, path: (string | number)[]) => {
      if ('combinator' in node) {
        if (depth > SEGMENT_MAX_GROUP_DEPTH) {
          issue(`条件组最多嵌套 ${SEGMENT_MAX_GROUP_DEPTH} 层`, path);
        }
        node.children.forEach((child, i) => walk(child, depth + 1, path.concat('children', i)));
        return;
      }
      conditionCount += 1;
      if (conditionCount > SEGMENT_MAX_CONDITIONS) {
        issue(`条件总数不能超过 ${SEGMENT_MAX_CONDITIONS} 条`, path);
        return;
      }
      validateSegmentConditionInvariants(node, (message) => issue(message, path));
    };
    walk(spec.root, 1, ['root']);
  });
export type CustomerSegmentSpecV2 = z.infer<typeof CustomerSegmentSpecV2Schema>;

/**
 * 分群 filterSpec 联合契约：
 * - V2 `{ version: 2, root: { combinator, children[] } }`（builder 创建/编辑）
 * - V1 遗留 `{ conditions: [...] }`（AI 编译产物与历史已保存分群，执行器自动归一化为 AND 根组）
 */
export const CustomerSegmentSpecSchema = z.union([
  CustomerSegmentSpecV2Schema,
  CustomerSegmentLegacySpecSchema,
]);
export type CustomerSegmentSpec = z.infer<typeof CustomerSegmentSpecSchema>;

/** 分群 spec 版本：V2=2，遗留平面=1（写入 CustomerSegment.compileVersion） */
export function getSegmentSpecVersion(spec: CustomerSegmentSpec): 1 | 2 {
  return 'version' in spec && spec.version === SEGMENT_SPEC_VERSION ? 2 : 1;
}

/** 任意版本 spec 归一化为 V2 条件组树（执行器/格式化/编辑器单入口） */
export function normalizeSegmentSpec(spec: CustomerSegmentSpec): SegmentRuleGroup {
  if (getSegmentSpecVersion(spec) === 2) return (spec as CustomerSegmentSpecV2).root;
  return {
    combinator: 'AND',
    children: (spec as CustomerSegmentSpecLegacy).conditions,
  };
}

/** 拉平条件组树（维度检查/提示/摘要用） */
export function collectSegmentConditions(spec: CustomerSegmentSpec): SegmentCondition[] {
  const out: SegmentCondition[] = [];
  const walk = (node: SegmentRuleNode) => {
    if ('combinator' in node) node.children.forEach(walk);
    else out.push(node);
  };
  walk(normalizeSegmentSpec(spec));
  return out;
}

export function hasSegmentConditionType(
  spec: CustomerSegmentSpec,
  type: SegmentCondition['type'],
): boolean {
  return collectSegmentConditions(spec).some((c) => c.type === type);
}

/** customer_segment 场景编译出参契约（「LLM 只产配置不执行」范式：warnings 单出口） */
export const CustomerSegmentCompileOutputSchema = z.object({
  name: z.string().min(1).max(30), // LLM 建议分群名（运营可改）
  spec: CustomerSegmentSpecSchema,
  warnings: z.array(z.string()).max(5).catch([]), // 数据缺口/不可查维度（年龄无数据源等）
  assumptions: z.array(z.string()).max(5).catch([]), // 「近期=30天」等默认假设
});
export type CustomerSegmentCompileOutput = z.infer<typeof CustomerSegmentCompileOutputSchema>;

// ============================================
// 计划群发契约（PRD F11）——Campaign.content 的判别联合 + 预检/回执聚合形状。
// 附件口径对齐企微 add_msg_template（text ≤4000 字节 / attachments ≤9 / image 走
// media_id 派发时上传）。图片/封面字段命名走 file-url 白名单口径（存相对路径，禁裸 url）。
// ============================================

export const CampaignMsgTypeSchema = z.enum(['TEXT', 'IMAGE', 'LINK', 'MINIPROGRAM']);
export type CampaignMsgType = z.infer<typeof CampaignMsgTypeSchema>;

export const CampaignContentSchema = z.discriminatedUnion('msgType', [
  z.object({ msgType: z.literal('TEXT'), text: z.string().min(1).max(4000) }),
  z.object({ msgType: z.literal('IMAGE'), imageAssetUrl: z.string().min(1) }),
  z.object({
    msgType: z.literal('LINK'),
    title: z.string().min(1).max(100),
    url: z.string().min(1).max(500),
    desc: z.string().max(200).optional(),
    picAssetUrl: z.string().optional(),
  }),
  z.object({
    msgType: z.literal('MINIPROGRAM'),
    title: z.string().min(1).max(100),
    page: z.string().min(1).max(500),
    appid: z.string().min(1),
    picAssetUrl: z.string().min(1), // 小程序卡封面必填（pic_media_id）
  }),
]);
export type CampaignContent = z.infer<typeof CampaignContentSchema>;

/** 预检快照（Campaign.precheckReport；频控跳过为估算值——官方终端频控对调用方不可见） */
export const CampaignPrecheckReportSchema = z.object({
  totalCount: z.number().int(), // 分群命中总人数
  reachableCount: z.number().int(), // 群发可达（有 external_userid 且有归属）
  byOwner: z.array(
    z.object({
      ownerEmployeeId: z.string(),
      ownerName: z.string().nullable(),
      count: z.number().int(),
    }),
  ),
  freqSkipEstimate: z.number().int().default(0), // 平台频控预计跳过（估算）
  estimatedSend: z.number().int(), // 预计实际送入任务人数
});
export type CampaignPrecheckReport = z.infer<typeof CampaignPrecheckReportSchema>;

/** 派发/回执聚合快照（Campaign.dispatchReport；不存全量 id） */
export const CampaignDispatchReportSchema = z.object({
  materializedCount: z.number().int().optional(), // dispatch 时物化人数
  byOwner: z
    .array(
      z.object({
        ownerEmployeeId: z.string(),
        ownerName: z.string().nullable(),
        count: z.number().int(),
      }),
    )
    .optional(),
  senders: z
    .array(
      z.object({ userid: z.string(), status: z.number().int(), sendTime: z.number().optional() }),
    )
    .optional(), // get_groupmsg_task status: 0未执行/1发送中/2已发送/3已过期
  sendResult: z
    .object({
      sent: z.number().int().default(0), // 已发送
      failedNotFriend: z.number().int().default(0), // 客户非好友
      blockedByOfficialFreq: z.number().int().default(0), // 客户已收到其他群发（官方频控拒绝）
    })
    .optional(),
});
export type CampaignDispatchReport = z.infer<typeof CampaignDispatchReportSchema>;

// ============================================
// 语气风格学习（style-training）：批次来源 / 场景标签 / 语气画像契约
// ============================================

/** 批次来源：粘贴文本 / 上传文件（txt/csv） */
export const StyleBatchSourceTypeSchema = z.enum(['PASTE', 'FILE']);
export type StyleBatchSourceType = z.infer<typeof StyleBatchSourceTypeSchema>;

/** 示例话术场景标签（管理侧分类位；检索不按标签过滤，为后续优化留口） */
export const StyleSceneTagSchema = z.enum([
  'OFF_TOPIC',
  'GREETING',
  'CONSULT',
  'SALES',
  'AFTERSALE',
  'OTHER',
]);
export type StyleSceneTag = z.infer<typeof StyleSceneTagSchema>;

/**
 * 语气画像（style_analysis 场景 LLM 出参 → AgentProfile.styleProfile）。
 * 手写恒有值类型（zod v4 .catch 会把 infer 变 optional），字段全 clamp/catch——LLM 出参永不炸注入链。
 */
export interface AgentStyleProfile {
  overview: string; // 整体语气画像一段话（≤500 字）
  traits: string[]; // 语气特征短句（3-8 条）
  vocabulary: string[]; // 高频用语/口头禅（≤15 条）
  taboos: string[]; // 语气禁忌（≤5 条）
  formality: 'CASUAL' | 'FRIENDLY' | 'PROFESSIONAL' | 'FORMAL';
}
export const AgentStyleProfileSchema = z.object({
  overview: z
    .string()
    .transform((s) => s.trim().slice(0, 500))
    .catch(''),
  traits: z
    .array(z.unknown())
    .transform((items) =>
      items
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 80))
        .slice(0, 8),
    )
    .catch([]),
  vocabulary: z
    .array(z.unknown())
    .transform((items) =>
      items
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 30))
        .slice(0, 15),
    )
    .catch([]),
  taboos: z
    .array(z.unknown())
    .transform((items) =>
      items
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 80))
        .slice(0, 5),
    )
    .catch([]),
  formality: z.enum(['CASUAL', 'FRIENDLY', 'PROFESSIONAL', 'FORMAL']).catch('FRIENDLY'),
});
export type AgentStyleProfileInput = z.input<typeof AgentStyleProfileSchema>;

/** 提炼出的代表性问答示例（style_analysis 出参数组元素） */
export const StyleExampleDraftSchema = z.object({
  sceneTag: StyleSceneTagSchema.catch('OTHER'),
  customerMsg: z
    .string()
    .transform((s) => s.trim().slice(0, 500))
    .catch(''),
  servicerReply: z
    .string()
    .transform((s) => s.trim().slice(0, 500))
    .catch(''),
});

/** style_analysis 场景 LLM 出参：语气画像 + 代表性问答示例 */
export interface StyleAnalysisResult {
  styleProfile: AgentStyleProfile;
  examples: { sceneTag: StyleSceneTag; customerMsg: string; servicerReply: string }[];
}
export const StyleAnalysisResultSchema = z.object({
  styleProfile: AgentStyleProfileSchema,
  examples: z
    .array(StyleExampleDraftSchema)
    .transform((items) => {
      const seen = new Set<string>();
      return items
        .filter((e) => {
          if (!e.customerMsg || !e.servicerReply) return false;
          const key = `${e.customerMsg}::${e.servicerReply}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, 20);
    })
    .catch([]),
});

export function parseStyleAnalysisResult(data: unknown): StyleAnalysisResult | null {
  const r = StyleAnalysisResultSchema.safeParse(data);
  // 画像 overview 为空 = 提炼失败（示例可缺，画像不可缺）
  return r.success && r.data.styleProfile.overview ? (r.data as StyleAnalysisResult) : null;
}

export const CreateAgentProfileSchema = z.object({
  // 场景即消费方（枚举收敛）：新增场景必须先扩 AgentProfileSceneKeySchema
  sceneKey: AgentProfileSceneKeySchema,
  name: z.string().min(1, '名称不能为空').max(50),
  enabled: z.boolean().optional().default(true),
  personaPrompt: z.string().max(8000).nullable().optional(),
  fallbackText: z.string().max(2000).nullable().optional(),
  llmModel: z.string().max(100).nullable().optional(),
  llmTemperature: z.number().min(0).max(2).nullable().optional(),
  /** 思考开关：null/省略 = 跟随模型默认；true = thinking enabled；false = thinking disabled */
  thinkingEnabled: z.boolean().nullable().optional(),
  llmConfigId: z.string().max(50).nullable().optional(),
  /** 工具白名单：null/省略 = 不限（注册表全量）；[] = 显式全禁（消费方走非工具降级链） */
  tools: AgentToolsConfigSchema.nullable().optional(),
  /** 工具循环预算覆盖：null/省略 = 场景默认值 */
  loopParams: AgentLoopParamsSchema.nullable().optional(),
  /** 语气画像（style_analysis 场景产物，批次 apply 写入）：null/省略 = 不注入；清空即回滚 */
  styleProfile: AgentStyleProfileSchema.nullable().optional(),
});

// 寻址键 sceneKey 不可改（消费方按场景键查找）
export const UpdateAgentProfileSchema = CreateAgentProfileSchema.partial().omit({
  sceneKey: true,
});

export type AgentProfileSceneKey = z.infer<typeof AgentProfileSceneKeySchema>;
export type CreateAgentProfileInput = z.infer<typeof CreateAgentProfileSchema>;

// ============================================
// 老板经营洞察助手（boss_insight）：SSE 事件契约 + 会话历史校验
// ============================================

/** SSE 事件流（POST /api/agent-chat 响应帧），前后端共享同一 schema */
export const BossAgentChatEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('delta'), text: z.string() }),
  z.object({ type: z.literal('tool_start'), name: z.string(), label: z.string() }),
  z.object({ type: z.literal('tool_end'), name: z.string(), ok: z.boolean(), ms: z.number() }),
  z.object({
    type: z.literal('done'),
    usage: z
      .object({ inputTokens: z.number().nullable(), outputTokens: z.number().nullable() })
      .nullable()
      .optional(),
  }),
  z.object({ type: z.literal('error'), message: z.string() }),
]);
export type BossAgentChatEvent = z.infer<typeof BossAgentChatEventSchema>;

/** 前端全量携带的会话历史（服务端二次校验：硬限 40 条 × 4000 字符） */
export const BossChatHistorySchema = z
  .array(
    z.object({
      role: z.enum(['user', 'assistant']),
      content: z.string().max(4000),
    }),
  )
  .max(40);
export type BossChatHistory = z.infer<typeof BossChatHistorySchema>;

// ============================================
// 员工端助手（staff_chat / 小芬）：SSE 事件契约 + 数据卡 + 换会话响应
// 消费方：staffapp（罗丽芬员工端小程序，luolifen-mono 仓）+ apps/api staff 模块。
// 与 BossAgentChatEventSchema 相互独立（生命周期与附件语义不同，不共用 union）。
// ============================================

/** 数据卡三型：metrics 大数字 / list 名单 / detail 键值（staffapp 渲染，demo 范式同款） */
export const StaffCardSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('metrics'),
    title: z.string().max(30).optional(),
    /** ≤4 项大数字；delta 为可选环比/同比文案（如「+18.4%」） */
    items: z
      .array(
        z.object({
          value: z.string().max(16),
          label: z.string().max(16),
          delta: z.string().max(16).optional(),
        }),
      )
      .min(1)
      .max(4),
  }),
  z.object({
    type: z.literal('list'),
    title: z.string().max(30).optional(),
    /** ≤6 行名单，每行 [主文案, 辅文案] */
    rows: z
      .array(z.tuple([z.string().max(40), z.string().max(60)]))
      .min(1)
      .max(6),
  }),
  z.object({
    type: z.literal('detail'),
    title: z.string().max(30).optional(),
    /** ≤8 行键值明细 */
    rows: z
      .array(z.tuple([z.string().max(20), z.string().max(60)]))
      .min(1)
      .max(8),
  }),
]);
export type StaffCard = z.infer<typeof StaffCardSchema>;

/** 跳转动作语义键：URL 白名单在客户端映射，服务端只发 key（拆分方案 §6「跳转有白名单」） */
export const StaffChatActionKeySchema = z.enum([
  'go_receive_list',
  'go_deliver_list',
  'go_store_health',
  'go_tasks',
  'go_customers',
  'go_performance_register',
]);
export type StaffChatActionKey = z.infer<typeof StaffChatActionKeySchema>;

/** SSE 事件流（POST /api/staff/chat/stream 响应帧），staffapp 流式层与 API 共享同一 schema */
export const StaffChatEventSchema = z.discriminatedUnion('type', [
  /** 阶段提示（「正在查询数据…」），四拍编排第一拍 */
  z.object({ type: z.literal('stage'), text: z.string().max(30) }),
  /** 正文增量 */
  z.object({ type: z.literal('delta'), text: z.string() }),
  z.object({ type: z.literal('tool_start'), name: z.string().max(64), label: z.string().max(16) }),
  z.object({
    type: z.literal('tool_end'),
    name: z.string().max(64),
    ok: z.boolean(),
    ms: z.number().nonnegative(),
  }),
  /** 收尾：attachments 数据卡（≤3，取自工具出参 cards）、actions 跳转键（≤2） */
  z.object({
    type: z.literal('done'),
    attachments: z.array(StaffCardSchema).max(3).optional(),
    actions: z
      .array(z.object({ key: StaffChatActionKeySchema, label: z.string().max(16) }))
      .max(2)
      .optional(),
    usage: z
      .object({ inputTokens: z.number().nullable(), outputTokens: z.number().nullable() })
      .nullable()
      .optional(),
  }),
  z.object({ type: z.literal('error'), message: z.string().max(200) }),
]);
export type StaffChatEvent = z.infer<typeof StaffChatEventSchema>;

/** 员工端会话历史（P0 无状态：前端带最近纯文本，服务端二次校验：硬限 20 条 × 2000 字符） */
export const StaffChatHistorySchema = z
  .array(
    z.object({
      role: z.enum(['user', 'assistant']),
      content: z.string().max(2000),
    }),
  )
  .max(20);
export type StaffChatHistory = z.infer<typeof StaffChatHistorySchema>;

/** 对话请求体（POST /api/staff/chat/stream 与 POST /api/staff/chat 共用） */
export const StaffChatRequestSchema = z.object({ messages: StaffChatHistorySchema });
export type StaffChatRequest = z.infer<typeof StaffChatRequestSchema>;

/** 同步端点响应体（普通返回走全局包装 {success,data}，data 为此形状；stream 端点不用它） */
export const StaffChatSyncResponseSchema = z.object({
  reply: z.string().min(1),
  attachments: z.array(StaffCardSchema).max(3).optional(),
  actions: z
    .array(z.object({ key: StaffChatActionKeySchema, label: z.string().max(16) }))
    .max(2)
    .optional(),
});
export type StaffChatSyncResponse = z.infer<typeof StaffChatSyncResponseSchema>;

/**
 * 换会话响应体（POST /api/staff/auth/exchange，@Res() 直写的裸形状——
 * staffapp mall.ts 已按 { token, expireAt毫秒 } 消费，契约冻结）。
 * 手机号不回传（拆分方案三条底线：手机号不进模型上下文、不给前端多余敏感面）。
 * P1 角色化：staff.identities 透出业务身份（'guide'|'expert'，取自影子记录
 * staff_accounts.identities，与票 identities 同源）——staffapp 按 scope+identities
 * 做工具页形态过滤；店长/负责人通常为空数组。
 */
export const StaffExchangeResponseSchema = z.object({
  token: z.string().min(1),
  /** 毫秒时间戳 */
  expireAt: z.number().int().positive(),
  staff: z.object({
    name: z.string().min(1),
    scope: z.enum(['HQ', 'DEALER', 'STORE', 'SELF']),
    dealerName: z.string(),
    brandName: z.string().nullable(),
    identities: z.array(z.enum(['guide', 'expert'])),
  }),
});
export type StaffExchangeResponse = z.infer<typeof StaffExchangeResponseSchema>;
export type UpdateAgentProfileInput = z.infer<typeof UpdateAgentProfileSchema>;
/** 输入形状（default 字段可省略），供 service/router 入参使用 */
export type CreateAgentProfilePayload = z.input<typeof CreateAgentProfileSchema>;

// ============================================
// LLM 出参契约（LLM JSON 输出的 safeParse 降级）
// 白名单回退 / clamp / 默认值收敛于此，不抛异常（reply 缺失除外）。
// 消费方：sales-llm（kf_reception）/ copilot-llm（copilot_copy + contact_tags）
// ============================================

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/** KF 接待 JSON 出参；reply 缺失/非字符串 = safeParse 失败（调用方 throw → fallback 话术） */
// 手写输出类型而非 z.infer：zod v4 的 .catch() 会把字段 infer 成 optional，
// 但运行时 catch 后恒有值，类型须如实反映「恒有值」契约
export interface SalesLlmResponse {
  reply: string;
  newState: SessionState;
  intentLevel: IntentLevel;
  sendPaymentLink: boolean;
  escalateToHuman: boolean;
  confidence: number;
  recommendedProductId?: string;
  escalationReason?: string;
  /** 知识库参考链接（LLM 只能原样回抄 prompt 注入的条目 URL；服务端白名单二次过滤后经 sendLink 下发） */
  references?: string[];
}
export const SalesLlmResponseSchema = z.object({
  reply: z.string().min(1),
  newState: SessionStateSchema.catch('GREETING'),
  intentLevel: IntentLevelSchema.catch('UNKNOWN'),
  sendPaymentLink: z.boolean().catch(false),
  escalateToHuman: z.boolean().catch(false),
  /** 数字 clamp [0,1]；非数字/缺失 → 0.5 */
  confidence: z.number().transform(clamp01).catch(0.5),
  recommendedProductId: z
    .string()
    .nullish()
    .transform((v) => v || undefined)
    .catch(undefined),
  escalationReason: z
    .string()
    .nullish()
    .transform((v) => v || undefined)
    .catch(undefined),
  /** 协议级宽松过滤（https? 前缀 + 上限 5）；防编造的强校验 = 服务端白名单精确匹配，此处不管 */
  references: z
    .array(z.string().max(2048))
    .nullish()
    .transform((v) => (v ?? []).filter((u) => /^https?:\/\//.test(u)).slice(0, 5))
    .catch([]),
});

/**
 * LLM 出参 safeParse 帮助函数：成功时把 z.output（catch 字段被 zod v4 标为 optional）
 * 收敛为上方手写的「恒有值」契约类型（运行时 catch 后保证有值）；失败返回 null。
 */
export function parseSalesLlmResponse(data: unknown): SalesLlmResponse | null {
  const r = SalesLlmResponseSchema.safeParse(data);
  return r.success ? (r.data as SalesLlmResponse) : null;
}

// ============================================
// KF 前置路由意图（意图识别 + 分发路由的出参契约）
// 与 IntentCategory（侧边栏「问什么」）、IntentLevel（「多强」）正交：本枚举决策「接下来怎么处理」
// ============================================

export const KfRouteIntentSchema = z.enum([
  'OFF_TOPIC',
  'CONSULT',
  'SALES',
  'AFTERSALE',
  'UNKNOWN',
]);
export type KfRouteIntent = z.infer<typeof KfRouteIntentSchema>;

/** KF 意图分类 JSON 出参；intent 非法值收敛为 CONSULT（可用性优先，降级走生成全流程） */
// 手写恒有值类型，同 SalesLlmResponse 模式（zod v4 .catch() 字段 infer 成 optional 但运行时恒有值）
export interface KfIntentResponse {
  intent: KfRouteIntent;
  confidence: number;
  recommendedProductId?: string;
}
export const KfIntentResponseSchema = z.object({
  intent: KfRouteIntentSchema.catch('CONSULT'),
  confidence: z.number().transform(clamp01).catch(0.5),
  recommendedProductId: z
    .string()
    .nullish()
    .transform((v) => v || undefined)
    .catch(undefined),
});

export function parseKfIntentResponse(data: unknown): KfIntentResponse | null {
  const r = KfIntentResponseSchema.safeParse(data);
  return r.success ? (r.data as KfIntentResponse) : null;
}

/** KF 升级转接交接摘要（kf_handoff 场景 LLM 出参）：给接手专员的一眼上下文 */
// 手写恒有值类型，同 KfIntentResponse 模式；解析失败或诉求为空 → null（降级为无摘要交接）
export interface KfHandoffSummary {
  customerDemand: string; // 客户诉求
  aiAnswered: string; // AI 已答
  emotion: string; // 客户情绪（自由词，如 着急/不满/平静）
  keyMemory: string[]; // 关键记忆（历史偏好/订单/禁忌）
  suggestedAction: string; // 建议优先动作
}
export const KfHandoffSummarySchema = z.object({
  customerDemand: z.string().catch(''),
  aiAnswered: z.string().catch(''),
  emotion: z.string().catch(''),
  keyMemory: z.array(z.string()).catch([]),
  suggestedAction: z.string().catch(''),
});

export function parseKfHandoffSummary(data: unknown): KfHandoffSummary | null {
  const r = KfHandoffSummarySchema.safeParse(data);
  if (!r.success) return null;
  const s = r.data as KfHandoffSummary;
  return s.customerDemand ? s : null;
}

/** kf_query_fix 出参契约：多轮上下文 → 独立检索 query；失败由服务方降级原文 */
export const KfQueryFixResponseSchema = z.object({ query: z.string().min(1).max(500) });
export type KfQueryFixResponse = z.infer<typeof KfQueryFixResponseSchema>;

// ─── Agent 触发器（三期：受限 cron + 动作白名单 + AgentRun 审计）──────────────
// 动作白名单 = 枚举封闭集（无发送类动作值可存在，PRD P1 结构性保障）；
// schedule 受限枚举（非任意 cron），dispatcher 每小时整点扫表 CAS 抢占。

export const AgentTriggerActionSchema = z.enum([
  'GENERATE_TASK',
  'PROFILE_REFRESH',
  'SUMMARY_REPORT',
  'STAFF_DAILY_REPORT',
  'STORE_HEALTH_SNAPSHOT',
]);
export const AgentTriggerScheduleSchema = z.enum([
  'HOURLY',
  'DAILY_04',
  'DAILY_09',
  'DAILY_20',
  'DAILY_21',
  'ON_EVENT',
]);
export const AgentRunStatusSchema = z.enum(['RUNNING', 'SUCCEEDED', 'FAILED']);
export type AgentTriggerAction = z.infer<typeof AgentTriggerActionSchema>;
export type AgentTriggerSchedule = z.infer<typeof AgentTriggerScheduleSchema>;
export type AgentRunStatus = z.infer<typeof AgentRunStatusSchema>;

/** GENERATE_TASK 参数：给「有主且近 N 天无互动」客户批量建 FOLLOW_UP 任务（v1 仅 FOLLOW_UP：REPURCHASE 挂订单钩子 / ESCALATION 挂转人工） */
export const GenerateTaskParamsSchema = z.object({
  taskType: z.literal('FOLLOW_UP').default('FOLLOW_UP'),
  title: z.string().min(1).max(100),
  maxCount: z.number().int().min(1).max(200).default(20),
  idleDays: z.number().int().min(1).max(30).default(3),
});
/** PROFILE_REFRESH 参数：复用 customer-profile 批量刷新（stale 过滤 + 锁防双跑） */
export const ProfileRefreshParamsSchema = z.object({
  maxCount: z.number().int().min(1).max(200).default(50),
});
/** SUMMARY_REPORT 参数：v1 固定昨日口径（空对象占位，判别联合要求 params 键存在） */
export const SummaryReportParamsSchema = z.object({}).default({});
/** STORE_HEALTH_SNAPSHOT 参数：默认昨日；可选 date 覆盖（幂等重算指定自然日） */
export const StoreHealthSnapshotParamsSchema = z
  .object({
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .default({});
/** STAFF_DAILY_REPORT 参数：v1 固定当日口径、扇出范围固定 isActive 且 scope∈{DEALER,STORE}（空对象占位） */
export const StaffDailyReportParamsSchema = z.object({}).default({});

/** 判别联合：params 形状绑定 action，写入口拦截 */
const triggerFields = {
  name: z.string().min(1, '名称不能为空').max(50),
  schedule: AgentTriggerScheduleSchema,
  /** schedule=ON_EVENT 时必填：匹配的事件 type（须在 EVENT_CATALOG 内）；其余 schedule 不允许携带 */
  eventType: z.string().optional(),
  enabled: z.boolean().optional().default(true),
};
export const CreateAgentTriggerSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('GENERATE_TASK'),
    ...triggerFields,
    params: GenerateTaskParamsSchema,
  }),
  z.object({
    action: z.literal('PROFILE_REFRESH'),
    ...triggerFields,
    params: ProfileRefreshParamsSchema,
  }),
  z.object({
    action: z.literal('SUMMARY_REPORT'),
    ...triggerFields,
    params: SummaryReportParamsSchema.optional(),
  }),
  z.object({
    action: z.literal('STAFF_DAILY_REPORT'),
    ...triggerFields,
    params: StaffDailyReportParamsSchema.optional(),
  }),
  z.object({
    action: z.literal('STORE_HEALTH_SNAPSHOT'),
    ...triggerFields,
    params: StoreHealthSnapshotParamsSchema.optional(),
  }),
]);
export type CreateAgentTriggerInput = z.infer<typeof CreateAgentTriggerSchema>;

/**
 * schedule=ON_EVENT 与 eventType 的配对校验（create/update 共用）。
 * 返回错误信息或 null（合法）：ON_EVENT 必须携带目录内事件 type；其余 schedule 不允许携带。
 */
export function validateTriggerScheduleEventType(
  schedule: AgentTriggerSchedule,
  eventType: string | null | undefined,
): string | null {
  if (schedule === 'ON_EVENT') {
    if (!eventType) return 'ON_EVENT 触发器必须指定 eventType';
    if (!EVENT_CATALOG[eventType]) return `未知事件类型：${eventType}（须在 EVENT_CATALOG 登记）`;
    return null;
  }
  return eventType ? '仅 ON_EVENT 触发器可指定 eventType' : null;
}

/** action 创建后不可改（params 形状绑定）；params 由 router 读行内 action 后按对应 Schema 复核 */
export const UpdateAgentTriggerSchema = z.object({
  name: z.string().min(1).max(50).optional(),
  enabled: z.boolean().optional(),
  schedule: AgentTriggerScheduleSchema.optional(),
  eventType: z.string().optional(),
  params: z.unknown().optional(),
});

/** AgentRun 产出摘要（SUMMARY_REPORT output 渲染契约；metrics 保持宽类型，展示映射在管理端） */
export const SummaryReportRunOutputSchema = z.object({
  window: z.object({ since: z.string(), until: z.string() }),
  metrics: z.record(z.string(), z.unknown()),
  narrative: z.string().nullable(),
});
export const GenerateTaskRunOutputSchema = z.object({
  scanned: z.number(),
  created: z.number(),
  skippedExisting: z.number(),
});
export const ProfileRefreshRunOutputSchema = z.object({
  scanned: z.number(),
  refreshed: z.number(),
  failed: z.number(),
});

// ─── M4-B 员工日报（STAFF_DAILY_REPORT output 渲染契约）──────────────────
// 推送原因码（listener 写回子 run output.push；不落手机号明文，映射只在服务端做）

/** 逐人日报推送结果（wecom listener 写回；SKIPPED_*=未推送原因审计） */
export const StaffDailyReportPushResultSchema = z.object({
  status: z.enum(['SENT', 'SKIPPED_WECOM_NOT_CONFIGURED', 'SKIPPED_NO_WECOM_MAPPING', 'FAILED']),
  detail: z.string().max(300).optional(),
});

/** 单人日报子 run output（AgentRun 审计页「员工日报」详情渲染用） */
export const StaffDailyReportRunOutputSchema = z.object({
  date: z.string(),
  person: z.object({
    name: z.string(),
    scope: z.string(),
    dealerName: z.string(),
  }),
  counts: z.object({
    todo: z.number(),
    done: z.number(),
    overdue: z.number(),
    urgent: z.number(),
  }),
  summary: z.object({ title: z.string(), rows: z.array(z.record(z.string(), z.unknown())) }),
  anomalies: z.object({
    overdueTotal: z.number(),
    urgedTotal: z.number(),
    overdueTasks: z.array(z.record(z.string(), z.unknown())),
    urgedTasks: z.array(z.record(z.string(), z.unknown())),
  }),
  /** 日报正文（模型生成或模板兜底），推送即发此段 */
  narrative: z.string().nullable(),
  /** true = 模型故障/未启用，退模板文案（早报先例） */
  degraded: z.boolean(),
  push: StaffDailyReportPushResultSchema.optional(),
});

/** 扇出父 run output（dispatcher 审计壳行渲染用；persons 供推送 listener 定位子 run） */
export const StaffDailyReportFanoutRunOutputSchema = z.object({
  date: z.string(),
  generated: z.number(),
  degraded: z.number(),
  failed: z.number(),
  persons: z.array(
    z.object({
      runId: z.string(),
      staffAccountId: z.string(),
      name: z.string(),
      scope: z.string(),
    }),
  ),
});

/** 画像要点条目（LLM 出参，at 由 persist 合并时赋）：展示层结构化产物，与 summary 段落同源一次生成 */
export interface ContactProfilePoint {
  text: string; // ≤80 字一句一主题（分号/句号已去掉，单条即要点行）
  weight: number; // 1-5 重要性自评（与 weight rubric 同标准：5 健康安全红线 / 3 常规 / 1 边缘）
}

/** 画像要点落库行（Contact.profilePoints Json 数组项）：at=该条形成时间，文本未变条目继承旧 at */
export interface ContactProfilePointRow extends ContactProfilePoint {
  at: string; // ISO 时间
}

/** 客户画像更新出参（customer_profile 场景 LLM 出参）：一段自然语言画像 + 标签副产品 + 结构化记忆 */
// 手写恒有值类型（zod v4 .catch 会把 infer 变 optional）；summary 为空 = 生成失败 → null（调用方按 llm_failed 降级）
export interface CustomerProfileUpdate {
  summary: string; // 画像段落（150-300 字自然语言）
  points: ContactProfilePoint[]; // 画像要点条目（展示层结构化产物，persist 按文本匹配继承形成时间）
  tags: string[]; // 语义标签副产品（词表映射模式：只含 ACTIVE 词表内词，写回 Contact.tags BEHAVIOR 条目）
  suggestedTags: string[]; // 词表外新词建议（落 TagDef PENDING 待审，运营批准后进词表）
  memories: ContactMemoryExtract[]; // 结构化记忆产出（applyRunResult diff 合并，缺失=保留）
  retractions: ContactMemoryRetract[]; // 显式废弃（唯一 LLM 删除通道，缺失绝不等于删除）
}
export interface ContactMemoryExtract {
  type: ContactMemoryType;
  subject: string; // ≤12 字主题词（沿用既有记忆的 subject 优先）
  content: string; // ≤200 字一句话结论
  confidence: number; // 0-1 自评，≥0.8 直接生效
  weight: number; // 1-5 重要性自评（与 confidence 正交：可信度≠重要性），5 健康安全红线 / 3 常规 / 1 边缘
  excerpt: string; // 素材原句摘录 ≤120 字（人读回链依据）
}
export interface ContactMemoryRetract {
  type: ContactMemoryType;
  subject: string;
  reason: string;
}

// 清洗单条记忆产出：字段缺省/超长/非法类型一律 catch 到合法值（LLM 出参永不炸注入链）
const MemoryExtractItemSchema = z.object({
  type: ContactMemoryTypeSchema.catch('PREFERENCE'),
  subject: z
    .string()
    .transform((s) => s.trim().slice(0, 12))
    .catch(''),
  content: z
    .string()
    .transform((s) => s.trim().slice(0, 200))
    .catch(''),
  confidence: z
    .number()
    .transform((n) => Math.min(1, Math.max(0, n)))
    .catch(0.5),
  weight: z
    .number()
    .transform((n) => Math.min(5, Math.max(1, Math.round(n))))
    .catch(MEMORY_WEIGHT_DEFAULT),
  excerpt: z
    .string()
    .transform((s) => s.trim().slice(0, 120))
    .catch(''),
});
// 清洗单条画像要点（概览 3 条 + 展开其余的展示层条目）
const ProfilePointItemSchema = z.object({
  text: z
    .string()
    .transform((s) =>
      s
        .trim()
        .replace(/[；;\n。]+$/, '')
        .slice(0, 80),
    )
    .catch(''),
  weight: z
    .number()
    .transform((n) => Math.min(5, Math.max(1, Math.round(n))))
    .catch(MEMORY_WEIGHT_DEFAULT),
});
const MemoryRetractItemSchema = z.object({
  type: ContactMemoryTypeSchema.catch('PREFERENCE'),
  subject: z
    .string()
    .transform((s) => s.trim().slice(0, 12))
    .catch(''),
  reason: z
    .string()
    .transform((s) => s.trim().slice(0, 200))
    .catch(''),
});

export const CustomerProfileUpdateSchema = z.object({
  summary: z
    .string()
    .transform((s) => s.trim().slice(0, 2000))
    .catch(''),
  points: z
    .array(z.unknown())
    .transform((items) =>
      items
        .map((p) => {
          const r = ProfilePointItemSchema.safeParse(p);
          return r.success ? r.data : null;
        })
        .filter((p): p is ContactProfilePoint => !!p && p.text.length > 0)
        .slice(0, PROFILE_POINTS_CAP),
    )
    .catch([]),
  tags: z
    .array(z.unknown())
    .transform((items) =>
      items
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, TAG_NAME_MAX))
        .slice(0, 8),
    )
    .catch([]),
  // AI 建议新词（词表外候选，落 TagDef PENDING 待审；api 层再做词表成员过滤）
  suggestedTags: z
    .array(z.unknown())
    .transform((items) =>
      items
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, TAG_NAME_MAX))
        .slice(0, TAG_SUGGESTION_MAX),
    )
    .catch([]),
  memories: z
    .array(z.unknown())
    .transform((items) =>
      items
        .map((m) => {
          const r = MemoryExtractItemSchema.safeParse(m);
          return r.success ? r.data : null;
        })
        .filter(
          (m): m is ContactMemoryExtract => !!m && m.subject.length > 0 && m.content.length > 0,
        )
        .slice(0, MEMORY_EXTRACT_CAP),
    )
    .catch([]),
  retractions: z
    .array(z.unknown())
    .transform((items) =>
      items
        .map((r) => {
          const p = MemoryRetractItemSchema.safeParse(r);
          return p.success ? p.data : null;
        })
        .filter((r): r is ContactMemoryRetract => !!r && r.subject.length > 0)
        .slice(0, MEMORY_RETRACT_CAP),
    )
    .catch([]),
});

export function parseCustomerProfileUpdate(data: unknown): CustomerProfileUpdate | null {
  const r = CustomerProfileUpdateSchema.safeParse(data);
  return r.success && r.data.summary ? (r.data as CustomerProfileUpdate) : null;
}

// ============================================
// ContactMemory Schemas（管理端/侧边栏人工写入）
// ============================================

/** 管理端/侧边栏保存记忆（人工条目自动上锁，LLM 不可覆盖） */
export const SaveContactMemorySchema = z.object({
  contactId: z.string().min(1),
  id: z.string().optional(), // 有 = 编辑既有条目
  type: ContactMemoryTypeSchema,
  subject: z
    .string()
    .transform((s) => s.trim().slice(0, 12))
    .refine((s) => s.length > 0, '主题词不能为空'),
  content: z
    .string()
    .transform((s) => s.trim().slice(0, 200))
    .refine((s) => s.length > 0, '内容不能为空'),
  confidence: z.number().min(0).max(1).optional(),
});
export type SaveContactMemoryInput = z.infer<typeof SaveContactMemorySchema>;

/** tRPC update 沿用的记忆字段校验（编辑既有条目） */
export const UpdateContactMemorySchema = z.object({
  type: ContactMemoryTypeSchema.optional(),
  subject: z
    .string()
    .transform((s) => s.trim().slice(0, 12))
    .optional(),
  content: z
    .string()
    .transform((s) => s.trim().slice(0, 200))
    .optional(),
  confidence: z.number().min(0).max(1).optional(),
  note: z.string().max(500).optional(),
});

/** Copilot 意图分析出参：category 白名单外 → GENERAL；心理值 clamp；缺失 → 0.5（恒有值） */
export interface CopilotIntentAnalysis {
  category: IntentCategory;
  psychology: { anxiety: number; priceSensitivity: number; trust: number };
  /** 洞察推送建议：此刻是否适合推一张商品卡/优惠券（null=不建议；投诉/禁忌场景必须 null） */
  pushHint?: { type: 'PRODUCT' | 'COUPON' | null; reason?: string } | null;
}
export const CopilotIntentAnalysisSchema = z.object({
  category: IntentCategorySchema.catch('GENERAL'),
  psychology: z
    .object({
      anxiety: z.number().transform(clamp01).catch(0.5),
      priceSensitivity: z.number().transform(clamp01).catch(0.5),
      trust: z.number().transform(clamp01).catch(0.5),
    })
    .catch({ anxiety: 0.5, priceSensitivity: 0.5, trust: 0.5 }),
  // 推送建议：AI 输出非法时整体降级 null（前端不渲染条目）；字段缺省视同不建议
  pushHint: z
    .object({
      type: z.enum(['PRODUCT', 'COUPON']).nullable().catch(null),
      reason: z.string().max(60).catch(''),
    })
    .nullable()
    .catch(null)
    .optional(),
});

export function parseCopilotIntent(data: unknown): CopilotIntentAnalysis | null {
  const r = CopilotIntentAnalysisSchema.safeParse(data);
  return r.success ? (r.data as CopilotIntentAnalysis) : null;
}
/** Copilot 标签萃取出参：字符串项 trim 截 12 字、最多 6 个；非数组/缺失 → [] */
export const CopilotUserTagsSchema = z.object({
  tags: z
    .array(z.unknown())
    .transform((items) =>
      items
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 12))
        .slice(0, 6),
    )
    .catch([]),
});

/** 失败（非法 JSON 结构）返回 null，调用方按语义降级为 [] */
export function parseCopilotUserTags(data: unknown): string[] | null {
  const r = CopilotUserTagsSchema.safeParse(data);
  return r.success ? r.data.tags : null;
}

// ============================================
// MomentDraft Schemas（企微朋友圈草稿：AI 生成辅助 + 人工下发）
// 红线：内容辅助，不自动发——发表由成员在企微客户端手动确认（官方 add_moment_task 形态）
// ============================================

/** 生命周期：DRAFT 草稿 → SUBMITTING 下发占位（防双发）→ SUBMITTED 企微已受理（jobid）→
 *  TASK_CREATED 任务已分发成员（moment_id，待成员客户端确认发表，终态）/ FAILED 失败（可重发可编辑） */
export const MomentDraftStatusSchema = z.enum([
  'DRAFT',
  'SUBMITTING',
  'SUBMITTED',
  'TASK_CREATED',
  'FAILED',
]);

export const CreateMomentDraftSchema = z.object({
  title: z.string().min(1, '标题不能为空').max(50),
  /** 朋友圈文案；企微上限 2000 字（4000 字节），字节上限在下发时服务端校验 */
  content: z.string().max(2000).default(''),
  /** 图片 URL 数组，≤9 张（企微限制），仅 JPG/PNG */
  images: z.array(z.string()).max(9).default([]),
  /** AI 生成输入：营销目的/主题说明 */
  purpose: z.string().max(2000).nullable().optional(),
  /** 关联商品（仅作为 AI 生成输入，不建外键） */
  productId: z.string().max(50).nullable().optional(),
  /** 发表成员 wecomUserid 列表（sender_list）；空 = 应用可见范围全员 */
  receiverUserids: z.array(z.string()).default([]),
});

export const UpdateMomentDraftSchema = CreateMomentDraftSchema.partial();

/** AI 文案生成入参（草稿未保存也可生成，故与 Create 拆开） */
export const GenerateMomentCopyInputSchema = z.object({
  purpose: z.string().min(1, '请先填写营销目的/主题').max(2000),
  productId: z.string().max(50).optional(),
});

// —— LLM 出参契约（朋友圈文案 3 版）：手写类型 + .catch() 宽容收敛，同 SalesLlmResponse 模式 ——
export interface MomentCopyVariants {
  variants: string[];
  /** 配图建议（仅提示文案，AI 不产图） */
  imageHint?: string;
}
export const MomentCopyVariantsSchema = z.object({
  variants: z
    .array(z.string())
    .transform((items) =>
      items.filter((t) => typeof t === 'string' && t.trim().length > 0).slice(0, 3),
    )
    .catch([]),
  imageHint: z
    .string()
    .nullish()
    .transform((v) => v || undefined)
    .catch(undefined),
});

/** 解析失败（非法 JSON / variants 为空）返回 null，调用方 throw 走「请重试」提示 */
export function parseMomentCopyVariants(data: unknown): MomentCopyVariants | null {
  const r = MomentCopyVariantsSchema.safeParse(data);
  if (!r.success || r.data.variants.length === 0) return null;
  return r.data;
}

export type MomentDraftStatus = z.infer<typeof MomentDraftStatusSchema>;
export type CreateMomentDraftInput = z.infer<typeof CreateMomentDraftSchema>;
export type UpdateMomentDraftInput = z.infer<typeof UpdateMomentDraftSchema>;
export type GenerateMomentCopyInput = z.infer<typeof GenerateMomentCopyInputSchema>;
/** 输入形状（default 字段可省略），供 service/router 入参使用 */
export type CreateMomentDraftPayload = z.input<typeof CreateMomentDraftSchema>;
export type UpdateMomentDraftPayload = z.input<typeof UpdateMomentDraftSchema>;

// ============================================
// 平台参数配置（SystemSetting）字段目录
// ============================================

export {
  SETTING_GROUPS,
  SETTING_KEY_ALIASES,
  SETTING_KEY_FALLBACKS,
  SETTING_DOMAIN_LABELS,
  SETTING_KIND_LABELS,
  DERIVED_SETTINGS,
  DISPLAY_CALLBACK_TEMPLATES,
  GetSettingGroupInputSchema,
  SaveSettingGroupSchema,
  INVENTORY_LOW_STOCK_THRESHOLD_KEY,
  INVENTORY_LOW_STOCK_THRESHOLD_DEFAULT,
} from './settings-catalog.js';
export type {
  SettingFieldType,
  SettingFieldDef,
  SettingGroupDef,
  SettingDomain,
  SettingKind,
  SaveSettingGroupInput,
  SettingFieldView,
} from './settings-catalog.js';

export {
  MASTER_DATA_MODES,
  MASTER_DATA_OVERRIDES,
  MASTER_DATA_DOMAINS,
  MASTER_DATA_SETTING_KEYS,
  MASTER_DATA_DOMAIN_LABELS,
  MASTER_DATA_READONLY_ERROR_CODE,
  MASTER_DATA_READONLY_MESSAGE,
  MASTER_DATA_SWITCH_BLOCKED_ERROR_CODE,
  MASTER_DATA_SWITCH_NEEDS_CONFIRM_ERROR_CODE,
  MASTER_DATA_READINESS_STATUSES,
  MASTER_DATA_READINESS_CHECK_STATUSES,
  MASTER_DATA_DICT_TYPES,
  MASTER_DATA_DICT_LABELS,
  MASTER_DATA_DICT_STALE_HOURS,
  MASTER_DATA_PROJECTION_STALE_DAYS,
  MASTER_DATA_RECONCILE_STALE_HOURS,
  MASTER_DATA_COVERAGE_WARN_THRESHOLD,
  PERSON_MASTER_RECONCILE_STATE_KEY,
  ORG_PROJECTION_APPLIED_REVISION_KEY,
  ORG_PROJECTION_APPLIED_AT_KEY,
  ORG_PROJECTION_APPLIED_FULL_KEY,
  MasterDataModeSchema,
  resolveMasterDataMode,
  resolveMasterDataModes,
  parsePersonMasterReconcileState,
  classifyMasterDataSwitch,
} from './masterdata.js';
export type {
  MasterDataMode,
  MasterDataOverride,
  MasterDataDomain,
  MasterDataModeView,
  MasterDataPreviewCategory,
  MasterDataPreviewItem,
  MasterDataPreviewBucket,
  MasterDataDomainPreview,
  MasterDataSwitchPreview,
  MasterDataReadinessStatus,
  MasterDataReadinessCheckStatus,
  MasterDataReadinessCheck,
  MasterDataReadinessSuggestedAction,
  MasterDataReadiness,
  MasterDataDictType,
  PersonMasterReconcileState,
  MasterDataSwitchGateInput,
  MasterDataSwitchGateResult,
} from './masterdata.js';

// ─── 管理后台信息架构（菜单 / 路由 / 角色勾选树 单一来源）───────────────────────
export {
  ADMIN_MODULE_KEYS,
  DEFAULT_DISABLED_MODULES,
  ADMIN_NAV,
  ADMIN_NAV_PAGES,
  ADMIN_NAV_PERMISSIONS,
  getNavPagePermissions,
  parseEnabledModules,
  isNavPageModuleEnabled,
  isNavGroup,
  isSuperAdminUser,
  canAccessNavPage,
  canSeeNavPage,
  canSeeNavTab,
  resolveNavSelectedKey,
  resolveNavOpenKeys,
  GRANT_GROUPS,
  GRANT_PERMISSIONS,
  GRANT_PERMISSION_LABELS,
  NON_NAV_PAGE_PERMISSIONS,
  MENU_PERMISSION_MIGRATION_MAP,
  SETTING_DOMAIN_KEYS,
} from './admin-nav.js';
export type {
  AdminModuleKey,
  AdminNavTabMeta,
  NavPermissionUser,
  AdminNavLeaf,
  NavPage,
  AdminNavGroup,
  AdminNavEntry,
  GrantActionDef,
  GrantResourceDef,
  GrantGroupDef,
} from './admin-nav.js';

export {
  STAFF_TASK_SURFACES,
  StaffTaskSurfaceSchema,
  STAFF_TASK_SUBJECT_TYPES,
  StaffTaskSubjectTypeSchema,
  STAFF_TASK_TYPES,
  StaffTaskTypeSchema,
  STAFF_TASK_SOURCE_TYPES,
  StaffTaskSourceTypeSchema,
  STAFF_TASK_OUTCOMES,
  StaffTaskOutcomeSchema,
  STAFF_TASK_OUTCOME_LABELS,
  STAFF_CUSTOMER_TASK_OUTCOMES,
  STAFF_GENERIC_TASK_OUTCOMES,
  STAFF_TASK_CATEGORIES,
  StaffTaskCategorySchema,
  resolveStaffTaskCategory,
  StaffTaskResultOptionSchema,
  STAFF_CUSTOMER_TASK_RESULT_OPTIONS,
  STAFF_GENERIC_TASK_RESULT_OPTIONS,
  staffTaskResultOptions,
  StaffTaskDetailRowSchema,
  StaffTaskAllowedActionsSchema,
  StaffScriptTaskSchema,
  STAFF_TASK_ASSIGN_TOS,
  StaffTaskAssignToSchema,
  STAFF_TASK_ASSIGN_TO_LABELS,
  isWechatPlaceholderName,
  sanitizeCustomerName,
  scrubWechatPlaceholder,
  STAFF_TASK_RULE_ACTIONS,
  StaffTaskRuleActionSchema,
  ITEMCODE_EVENT_TYPES,
  ItemcodeEventTypeSchema,
  ITEMCODE_CUSTOMER_RULE_EVENTS,
  STAFF_LOCAL_RULE_EVENTS,
  STAFF_CUSTOMER_RULE_EVENT_TYPES,
  STAFF_TASK_EVENT_TYPES,
  StaffTaskEventTypeSchema,
  STAFF_TASK_RULE_EVENT_TYPES,
  STAFF_TASK_RULE_DEFS,
  ItemcodeEventPayloadSchema,
  StaffDeactivatedPayloadSchema,
  ItemcodeInboundEventSchema,
  normalizeItemcodePayload,
  stripCustomerPhone,
  STAFF_TASK_STATUSES,
  StaffTaskStatusSchema,
  StaffTaskListQuerySchema,
  StaffCompleteTaskSchema,
  StaffRescheduleTaskSchema,
  StaffUrgeTaskSchema,
  StaffCreateTaskSchema,
  StaffPointsLedgerQuerySchema,
  StaffRedeemAddressSchema,
  StaffRedeemSchema,
  STAFF_SCOPES,
  StaffScopeSchema,
  STAFF_ASSIGNABLE_SCOPES,
  StaffAssignableScopeSchema,
  StaffRoleTaskRuleSchema,
  STAFF_ROLE_TASK_MATRIX,
  StaffStatsRowSchema,
  StaffStatsSummarySchema,
  StaffMonthlyStatsSchema,
  StaffStatsResponseSchema,
} from './staff-tasks.js';

// ─── 员工端顾客面（M3-C：列表/详情/拨号/记忆契约）───
export {
  StaffCustomerListQuerySchema,
  StaffCustomerRowSchema,
  StaffCustomerMemoryCreateSchema,
  StaffCustomerMemoryRowSchema,
  STAFF_ORDER_STATUS_LABELS,
  STAFF_COUPON_STATUS_LABELS,
  STAFF_MEMORY_STATUS_LABELS,
  STAFF_TASK_STATUS_LABELS,
  STAFF_MEMORY_TABOO_HINT,
  maskPhone,
} from './staff-customers.js';
export type {
  StaffCustomerListQuery,
  StaffCustomerRow,
  StaffCustomerListResponse,
  StaffCustomerMemoryCreateInput,
  StaffCustomerMemoryCreateResponse,
  StaffCustomerMemoryRow,
  StaffMemoryActionResponse,
  StaffCustomerOrderRow,
  StaffCustomerCouponRow,
  StaffCustomerSkinSummary,
  StaffCustomerItemcodeRow,
  StaffCustomerTaskRow,
  StaffCustomerDetailResponse,
} from './staff-customers.js';
export type {
  StaffTaskSurface,
  StaffTaskSubjectType,
  StaffTaskType,
  StaffTaskSourceType,
  StaffTaskOutcome,
  StaffTaskAssignTo,
  StaffTaskRuleAction,
  ItemcodeEventType,
  StaffLocalRuleEvent,
  StaffTaskEventType,
  StaffTaskRuleEventType,
  StaffCustomerRuleEventType,
  StaffTaskRuleDef,
  ItemcodeEventPayload,
  StaffDeactivatedPayload,
  ItemcodeInboundEvent,
  StaffTaskStatus,
  StaffTaskListQuery,
  StaffCompleteTaskInput,
  StaffRescheduleTaskInput,
  StaffUrgeTaskInput,
  StaffCreateTaskInput,
  StaffPointsLedgerQuery,
  StaffRedeemAddress,
  StaffRedeemInput,
  StaffScope,
  StaffAssignableScope,
  StaffRoleTaskRule,
  StaffStatsRow,
  StaffStatsSummary,
  StaffMonthlyStats,
  StaffStatsResponse,
  StaffTaskView,
  StaffTaskDetail,
  StaffTaskCategory,
  StaffTaskResultOption,
  StaffTaskDetailRow,
  StaffTaskAllowedActions,
  StaffScriptTaskInput,
  StaffTaskScriptVersion,
  StaffTaskScriptResponse,
} from './staff-tasks.js';
export {
  StaffPerformanceDraftSchema,
  StaffPerformanceDraftInputSchema,
  StaffPerformanceDraftResponseSchema,
} from './staff-performance.js';
export type {
  StaffPerformanceDraft,
  StaffPerformanceDraftInput,
  StaffPerformanceDraftResponse,
} from './staff-performance.js';

// ─── 一物一码入站事件真实载荷样本（M3-P0：夹具换真，与 mono open_mall_contract 同步维护）───
export { ITEMCODE_EVENT_PAYLOAD_EXAMPLES } from './itemcode-payload-examples.js';

// ─── 组织人员主数据投影（P1：mono → 商城 org.projection 契约）───
export {
  ORG_PROJECTION_EVENT_TYPE,
  OrgProjectionMemberSchema,
  OrgProjectionPayloadSchema,
} from './org-projection.js';
export type { OrgProjectionMember, OrgProjectionPayload } from './org-projection.js';

// ─── 统一事件流目录（vision §4.3 / backlog V2 #1）───────────────────────────
export {
  EVENT_CATEGORIES,
  EVENT_SOURCES,
  EVENT_CATALOG,
  EVENT_TYPES,
  getEventTypeDef,
  EmitEventSchema,
  ListEventsSchema,
} from './event-catalog.js';
export type {
  EventCategory,
  EventSource,
  EventTypeDef,
  EmitEventInput,
  ListEventsInput,
} from './event-catalog.js';

// ─── 营销策略引擎（F13）─────────────────────────────────────────────────────
export {
  MarketingActionSchema,
  MarketingDecisionModeSchema,
  MarketingSubjectTypeSchema,
  MarketingStrategyStatusSchema,
  MarketingRunStatusSchema,
  MARKETING_ACTION_META,
  MARKETING_DECISION_MODE_META,
  MARKETING_RUN_STATUS_META,
  MarketingFrequencyCapSchema,
  MarketingRuleParamsSchema,
  CreateMarketingStrategySchema,
  UpdateMarketingStrategySchema,
  MarketingDecisionOutputSchema,
} from './marketing.js';
export type {
  MarketingAction,
  MarketingDecisionMode,
  MarketingSubjectType,
  MarketingStrategyStatus,
  MarketingRunStatus,
  MarketingFrequencyCap,
  MarketingRuleParams,
  CreateMarketingStrategyInput,
  UpdateMarketingStrategyInput,
  MarketingDecisionOutput,
} from './marketing.js';

export {
  ReferralBoundSourceSchema,
  ReferralRelationStatusSchema,
  REFERRAL_RELATION_STATUS_META,
  REFERRAL_REJECT_REASON_META,
  ReferralBindSchema,
  REFERRAL_CODE_ALPHABET,
  REFERRAL_CODE_LENGTH,
} from './referral.js';
export type { ReferralBoundSource, ReferralRelationStatus, ReferralBindInput } from './referral.js';

export {
  SERVICE_SCENARIO_KEYS,
  SERVICE_SCENARIO_TRIGGER_KINDS,
  ServiceScenarioKeySchema,
  SERVICE_SCENARIO_DEFAULTS,
  SERVICE_SCENARIO_SAMPLES,
  renderScenarioTemplate,
  extractTemplateVars,
  makeUpdateServiceScenarioSchema,
} from './service-scenario.js';
export type {
  ServiceScenarioKey,
  ServiceScenarioTriggerKind,
  ServiceScenarioDef,
  ServiceScenarioDTO,
  UpdateServiceScenarioInput,
} from './service-scenario.js';

export {
  buildSignaturePayload,
  ITEMCODE_SIGN_HEADERS,
  SIGN_TIMESTAMP_WINDOW_SECONDS,
  SIGN_NONCE_TTL_SECONDS,
  AUTH_ERROR_CODES,
  CLAIM_CONFLICT_CODES,
  BRAND_MISMATCH_CODE,
  SOURCE_TIME_PATTERN,
  ErrorBodySchema,
  DealerDictSchema,
  ExpertDictSchema,
  ProductDictSchema,
  DictQuerySchema,
  makeDictPageSchema,
  DealersPageSchema,
  ExpertsPageSchema,
  ProductsPageSchema,
  DICT_ENDPOINTS,
  DICT_TYPES,
  InspectRequestSchema,
  InspectResultSchema,
  VerifyRequestSchema,
  VerifyResultSchema,
  ClaimRequestSchema,
  ExpertBonusSchema,
  ClaimResultSchema,
  ClaimQuerySchema,
  ClaimStatusSchema,
  CODE_ENDPOINTS,
  EXAMPLE_DEALERS_PAGE,
  EXAMPLE_EXPERTS_PAGE,
  EXAMPLE_PRODUCTS_PAGE,
  EXAMPLE_INSPECT_RESULT,
  EXAMPLE_VERIFY_RESULT,
  EXAMPLE_CODE_SEGMENT,
  EXAMPLE_CLAIM_REQUEST,
  EXAMPLE_CLAIM_RESULT,
  EXAMPLE_CLAIM_CONFLICT,
  EXAMPLE_CLAIM_STATUS,
  EXAMPLE_CLAIM_REVOKED_EVENT,
  MALL_NOTIFY_ENDPOINTS,
  NOTIFY_STAFF_WECOM_ENDPOINT,
  NOTIFY_STAFF_WECOM_SCOPE,
  NotifyStaffWecomRequestSchema,
  NotifyStaffWecomResponseSchema,
  EXAMPLE_NOTIFY_STAFF_WECOM_REQUEST,
  EXAMPLE_NOTIFY_STAFF_WECOM_RESPONSE,
  STAFF_BIND_WECOM_IDENTITY_ENDPOINT,
  STAFF_BIND_WECOM_IDENTITY_SCOPE,
  STAFF_BIND_WECOM_IDENTITY_REASONS,
  StaffBindWecomIdentityReasonSchema,
  StaffBindWecomIdentityRequestSchema,
  StaffBindWecomIdentityResponseSchema,
  EXAMPLE_STAFF_BIND_WECOM_IDENTITY_REQUEST,
  EXAMPLE_STAFF_BIND_WECOM_IDENTITY_RESPONSE,
  ClaimRevokedEventSchema,
  QUERY_ENDPOINTS,
  OUTBOX_EVENT_TYPES,
  CUSTOMER_EVENT_PAYLOAD_CONTRACT,
  STAFF_TICKET_KEY_SUFFIX,
  STAFF_TICKET_TTL_SECONDS,
  STAFF_TICKET_ERROR_CODES,
  EXAMPLE_STAFF_TICKET_PAYLOAD,
  StaffQuerySchema,
  StaffTicketPayloadSchema,
  CustomerActivityQuerySchema,
  CustomerActivityRowSchema,
  GuideOverviewQuerySchema,
  GuideOverviewGuideSchema,
  GuideOverviewManagingGuideSchema,
  GuideOverviewStoreSchema,
  GuideOverviewResponseSchema,
  EXAMPLE_GUIDE_OVERVIEW_RESPONSE,
  GuideStoresQuerySchema,
  GuideStoresStoreSchema,
  GuideStoresGuideSchema,
  GuideStoresResponseSchema,
  EXAMPLE_GUIDE_STORES_RESPONSE,
  OPEN_WRITE_ENDPOINTS,
  OPEN_WRITE_SCOPES,
  OPEN_MALL_SCOPES,
  GuideSetStoresRequestSchema,
  GuideSetStoresResponseSchema,
  GuideSetGuidesRequestSchema,
  GuideSetGuidesResponseSchema,
  PERSON_MAP_ENDPOINT,
  PersonMapQuerySchema,
  PersonMapItemSchema,
  PersonMapPageSchema,
  EXAMPLE_PERSON_MAP_PAGE,
} from './itemcode/open-mall-contract.js';

// ─── 员工端经销商美导看板（item 103 + item 113 门店下钻/调整）───
export {
  StaffGuideHealthSchema,
  StaffGuideOverviewStoreSchema,
  StaffGuideOverviewResponseSchema,
  StaffGuideDetailResponseSchema,
  StaffGuideStoresStoreSchema,
  StaffGuideStoresResponseSchema,
  StaffGuideStoresSaveResponseSchema,
} from './staff-guide-overview.js';
export type {
  StaffGuideHealth,
  StaffGuideOverviewStore,
  StaffGuideOverviewResponse,
  StaffGuideDetailResponse,
  StaffGuideStoresStore,
  StaffGuideStoresResponse,
  StaffGuideStoresSaveResponse,
} from './staff-guide-overview.js';

// ─── 门店健康度（H1+H2：store_metrics 拉取契约 + 快照行 + /api/staff/health 出参 + 合成口径单源）───
export {
  STORE_HEALTH_DATE_RE,
  STORE_HEALTH_DIMENSIONS,
  STORE_HEALTH_DEFAULTS,
  STORE_HEALTH_SCORED_METRICS,
  StoreMetricsQuerySchema,
  StoreMetricsItemSchema,
  StoreMetricsResponseSchema,
  StoreHealthGradeSchema,
  StoreHealthSnapshotSchema,
  StaffHealthResponseSchema,
  StoreHealthSnapshotRunOutputSchema,
  resolveStoreHealthConfig,
  computeHealthScores,
} from './store-health.js';
export type {
  StoreHealthDimension,
  StoreMetricsQuery,
  StoreMetricsResponse,
  StoreHealthGrade,
  StoreHealthSnapshot,
  StaffHealthResponse,
  StoreHealthConfig,
  StoreHealthScoresInput,
  StoreHealthScores,
} from './store-health.js';

export type {
  ErrorBody,
  DealerDict,
  ExpertDict,
  ProductDict,
  DictQuery,
  DictType,
  DealersPage,
  ExpertsPage,
  ProductsPage,
  InspectRequest,
  InspectResult,
  VerifyRequest,
  VerifyResult,
  ClaimRequest,
  ExpertBonus,
  ClaimResult,
  ClaimStatus,
  ClaimRevokedEvent,
  NotifyStaffWecomRequest,
  NotifyStaffWecomResponse,
  StaffBindWecomIdentityReason,
  StaffBindWecomIdentityRequest,
  StaffBindWecomIdentityResponse,
  QueryType,
  OutboxEventType,
  StaffQuery,
  StaffTicketPayload,
  StaffTicketErrorCode,
  CustomerActivityQuery,
  CustomerActivityRow,
  GuideOverviewResponse,
  GuideStoresQuery,
  GuideStoresResponse,
  OpenWriteEndpoint,
  GuideSetStoresRequest,
  GuideSetStoresResponse,
  GuideSetGuidesRequest,
  GuideSetGuidesResponse,
  PersonMapQuery,
  PersonMapItem,
  PersonMapPage,
} from './itemcode/open-mall-contract.js';

export {
  MERCHANT_APPLY_STATES,
  MERCHANT_TERMINAL_STATES,
  MERCHANT_SUBJECT_TYPES,
  MerchantSubjectTypeSchema,
  MerchantBankAccountTypeSchema,
  MerchantUboSchema,
  MerchantApplymentFormSchema,
  MerchantApplymentDraftSchema,
  MerchantAuditDetailItemSchema,
  MerchantAccountValidationSchema,
  BRAND_PROFIT_SHARING_RELATION_TYPES,
  BrandProfitSharingRelationTypeSchema,
  STANDARD_PROFIT_SHARING_RELATION_TYPES,
  StandardProfitSharingRelationTypeSchema,
  MerchantBindSourceSchema,
  MerchantManualBindSchema,
} from './merchant.js';
export type {
  MerchantApplyState,
  MerchantSubjectType,
  MerchantUbo,
  MerchantApplymentForm,
  MerchantApplymentDraft,
  MerchantAuditDetailItem,
  MerchantAccountValidation,
  BrandProfitSharingRelationType,
  StandardProfitSharingRelationType,
  MerchantBindSource,
  MerchantManualBindInput,
} from './merchant.js';
export {
  SKIN_METRIC_KEYS,
  SKIN_METRIC_LABELS,
  SKIN_METRICS_LOWER_IS_BETTER,
  SKIN_METRICS_NEUTRAL,
  SKIN_REPORT_FORBIDDEN_WORDS,
  SKIN_METRIC_LEVEL_LABELS,
  SKIN_QUESTIONNAIRE,
  SkinMetricSchema,
  SkinMetricsSchema,
  SkinReportDataSchema,
  SkinMetricLevelsSchema,
  SkinAssessmentSchema,
  SkinRecommendKindSchema,
  SkinRecommendSchema,
  SkinQuestionnaireAnswersSchema,
  SkinServiceItemStatusSchema,
  SKIN_CONCERN_OPTIONS,
  SkinConcernListSchema,
  ServiceCategoryStatusSchema,
  CreateServiceCategorySchema,
  UpdateServiceCategorySchema,
  CreateSkinServiceItemSchema,
  UpdateSkinServiceItemSchema,
  SkinTipStatusSchema,
  SKIN_TIP_SKIN_TYPE_OPTIONS,
  SkinTipSeasonSchema,
  SKIN_TIP_SEASON_OPTIONS,
  SkinTipTagListSchema,
  SKIN_TIP_MEDICAL_CLAIM_WORDS,
  findSkinTipMedicalViolations,
  CreateSkinTipSchema,
  UpdateSkinTipSchema,
  HomeTipsItemSchema,
  HomeTipsResponseSchema,
  skinReportTextOf,
  findSkinReportViolations,
  skinMetricDirection,
  skinMetricLabel,
  buildSkinMetrics,
  toSkinReportData,
  skinMetricDisplayScore,
  toSkinMetricViews,
} from './skin.js';
export type {
  SkinMetricKey,
  SkinMetric,
  SkinMetrics,
  SkinReportData,
  SkinMetricDirection,
  SkinMetricLevels,
  SkinAssessment,
  SkinRecommendKind,
  SkinRecommend,
  SkinMetricView,
  SkinQuestionKey,
  SkinQuestionnaireAnswers,
  SkinServiceItemStatus,
  SkinConcernOption,
  ServiceCategoryStatus,
  CreateServiceCategoryInput,
  UpdateServiceCategoryInput,
  CreateSkinServiceItemInput,
  UpdateSkinServiceItemInput,
  SkinTipStatus,
  SkinTipSkinTypeOption,
  SkinTipSeason,
  CreateSkinTipInput,
  UpdateSkinTipInput,
  HomeTipsItem,
  HomeTipsResponse,
} from './skin.js';
export {
  ChannelStoreListQuerySchema,
  ChannelCouponTemplateListQuerySchema,
  RebindChannelBindingSchema,
  ChannelBindingSourceSchema,
  ChannelBindingStatusSchema,
  AdminRebindChannelBindingSchema,
  AssignStoreStaffPairingSchema,
  UpdateEmployeePhoneSchema,
  ChannelBeauticianDeliverySchema,
  ChannelStoreStaffViewSchema,
  ChannelLiveCodeViewSchema,
  ChannelStoreViewSchema,
  ChannelBindingViewSchema,
  ChannelSwitchNoticeSchema,
  ChannelBindingResultSchema,
  OrderBeauticianGuideStaffSchema,
  OrderBeauticianGuideResponseSchema,
  BeauticianHandoverMigratorsSchema,
  BeauticianHandoverInputSchema,
  ExecuteBeauticianHandoverSchema,
} from './channel.js';
export type {
  ChannelStoreListQuery,
  ChannelCouponTemplateListQuery,
  RebindChannelBindingInput,
  ChannelBindingSource,
  ChannelBindingStatus,
  AdminRebindChannelBindingInput,
  AssignStoreStaffPairingInput,
  UpdateEmployeePhoneInput,
  ChannelBeauticianDelivery,
  ChannelStoreStaffView,
  ChannelLiveCodeView,
  ChannelStoreView,
  ChannelBindingView,
  ChannelSwitchNotice,
  ChannelBindingResult,
  OrderBeauticianGuideStaff,
  OrderBeauticianGuideResponse,
  BeauticianHandoverMigrators,
  BeauticianHandoverInput,
  ExecuteBeauticianHandoverInput,
} from './channel.js';
export {
  CouponApplyScopeTypeSchema,
  CouponValidityTypeSchema,
  WelcomeGiftPackStatusSchema,
  WelcomeGiftEligibilityModeSchema,
  WELCOME_GIFT_ELIGIBILITY_META,
  WelcomeGiftClaimStatusSchema,
  WelcomeGiftPackItemInputSchema,
  CreateWelcomeGiftPackSchema,
  UpdateWelcomeGiftPackSchema,
  ClaimWelcomeGiftInputSchema,
  SelectStoreForCouponSchema,
  PreviewOrderCouponsSchema,
  OrderRefundRequestStatusSchema,
  CreateOrderRefundRequestSchema,
  RejectOrderRefundRequestSchema,
  WelcomeGiftSkippedItemSchema,
  WelcomeGiftCouponSummarySchema,
} from './welcome-gift.js';
export type {
  CouponApplyScopeType,
  CouponValidityType,
  WelcomeGiftPackStatus,
  WelcomeGiftEligibilityMode,
  WelcomeGiftClaimStatus,
  WelcomeGiftPackItemInput,
  CreateWelcomeGiftPackInput,
  UpdateWelcomeGiftPackInput,
  ClaimWelcomeGiftInput,
  SelectStoreForCouponInput,
  PreviewOrderCouponsInput,
  OrderRefundRequestStatus,
  CreateOrderRefundRequestInput,
  RejectOrderRefundRequestInput,
  WelcomeGiftSkippedItem,
  WelcomeGiftCouponSummary,
} from './welcome-gift.js';

export {
  STORE_VISIT_CODE_SECRET_KEY,
  STORE_VISIT_CODE_HEX_LENGTH,
  CouponKindSchema,
  CouponStoreScopeTypeSchema,
  OrderFulfillTypeSchema,
  ClaimStoreCouponSchema,
  StaffFulfillOrderSchema,
  CouponGrantSourceChannelSchema,
  CouponGrantTouchStatusSchema,
  CouponGrantClaimStatusSchema,
  CouponGrantSummarySchema,
  CouponGrantPendingOutputSchema,
  CouponGrantClaimInputSchema,
  CouponGrantClaimOutputSchema,
  CouponGrantDisplayedInputSchema,
  CouponGrantAdminRowSchema,
  CouponGrantBatchInputSchema,
  CouponGrantBatchResultSchema,
  CouponGrantBatchOutputSchema,
  PointsNoticeItemSchema,
  PointsNoticePendingOutputSchema,
  PointsNoticeDisplayedInputSchema,
  signStoreVisitCode,
  buildStoreVisitToken,
  createStoreVisitToken,
  parseStoreVisitToken,
  verifyStoreVisitToken,
} from './store-coupon.js';
export type {
  CouponKind,
  CouponStoreScopeType,
  OrderFulfillType,
  ClaimStoreCouponInput,
  StaffFulfillOrderInput,
  CouponGrantSourceChannel,
  CouponGrantTouchStatus,
  CouponGrantClaimStatus,
  CouponGrantSummary,
  CouponGrantPendingOutput,
  CouponGrantClaimInput,
  CouponGrantClaimOutput,
  CouponGrantDisplayedInput,
  CouponGrantAdminRow,
  CouponGrantBatchInput,
  CouponGrantBatchResult,
  CouponGrantBatchOutput,
  PointsNoticeItem,
  PointsNoticePendingOutput,
  PointsNoticeDisplayedInput,
} from './store-coupon.js';
export {
  PROFIT_SHARING_CAP_BPS_KEY,
  PROFIT_SHARING_CAP_BPS_DEFAULT,
  PROFIT_SHARING_RATE_MAX_BPS,
  PROFIT_SHARING_FEE_BPS_KEY,
  PROFIT_SHARING_FEE_BPS_DEFAULT,
  PROFIT_SHARING_FEE_BPS_MAX,
  normalizeFeeRateBps,
  PROFIT_SHARING_ENABLED_KEY,
  PROFIT_SHARING_AFTERSALE_DAYS_KEY,
  PROFIT_SHARING_AFTERSALE_DAYS_DEFAULT,
  PROFIT_SHARING_MAX_RETRY_KEY,
  PROFIT_SHARING_MAX_RETRY_DEFAULT,
  PROFIT_SHARING_BILL_ENABLED_KEY,
  PROFIT_SHARING_AUTO_EXECUTE_KEY,
  PROFIT_SHARING_AUTO_EXECUTE_DEFAULT,
  PROFIT_SHARING_PAYEE_OWN_FIELD,
  normalizeRuleRates,
  getReceiverRateSum,
  validateRuleRates,
  ProfitSharingBeneficiarySchema,
  ProfitSharingPayeeTypeSchema,
  ProfitSharingRuleScopeSchema,
  ProfitSharingLedgerStatusSchema,
  SettlementStatementStatusSchema,
  ProfitSharingOrderStatusSchema,
  ProfitSharingReturnStatusSchema,
  ProfitSharingBillStatusSchema,
  ProfitSharingReceiverSnapshotSchema,
  ProfitSharingOrderSchema,
  ProfitSharingReturnSchema,
  ProfitSharingBillSchema,
  ProfitSharingOrderListQuerySchema,
  ProfitSharingReturnListQuerySchema,
  ProfitSharingBillListQuerySchema,
  QueryProfitSharingOrderSchema,
  RetryProfitSharingOrderSchema,
  QueryProfitSharingReturnSchema,
  CreateProfitSharingReturnSchema,
  RunProfitSharingBillCheckSchema,
  ProfitSharingEngineStatusSchema,
  CreateProfitSharingRuleSchema,
  UpdateProfitSharingRuleSchema,
  ToggleProfitSharingRuleSchema,
  ProfitSharingRuleListQuerySchema,
  ProfitSharingRuleSchema,
  ProfitSharingLedgerListQuerySchema,
  ProfitSharingLedgerSchema,
  ProfitSharingLedgerSumsSchema,
  GenerateSettlementStatementsSchema,
  SettlementStatementListQuerySchema,
  SettlementStatementSchema,
  SettleStatementOfflineSchema,
  ProfitSharingBatchStatusSchema,
  ProfitSharingBatchSettlementMethodSchema,
  ProfitSharingBatchBeneficiarySchema,
  ProfitSharingShareSettleStateSchema,
  isSettlementImageUrl,
  PreviewSettlementBatchSchema,
  CreateSettlementBatchSchema,
  SettlementBatchInvoiceFieldsSchema,
  UpdateSettlementBatchInvoiceSchema,
  SubmitSettlementBatchInvoiceSchema,
  ReleaseSettlementBatchSchema,
  ReleaseSettlementBatchesSchema,
  CancelSettlementBatchSchema,
  SettlementBatchListQuerySchema,
  StaffSettlementBatchListQuerySchema,
  SettlementBatchCandidateItemSchema,
  SettlementBatchPreviewSchema,
  ProfitSharingBatchSchema,
  ProfitSharingBatchItemSchema,
  ProfitSharingBatchDetailSchema,
  StaffSettlementBatchSummarySchema,
  StaffSettlementBatchListResultSchema,
  StaffSettlementLedgerStatusFilterSchema,
  StaffSettlementLedgerListQuerySchema,
  StaffSettlementLedgerDetailSchema,
  StaffSettlementLedgerItemSchema,
  StaffSettlementLedgerListResultSchema,
} from './settlement.js';
export type {
  ProfitSharingBeneficiary,
  ProfitSharingPayeeType,
  ProfitSharingRuleScope,
  ProfitSharingRuleRates,
  ProfitSharingRuleRateField,
  ProfitSharingRuleRateIssue,
  ProfitSharingLedgerStatus,
  SettlementStatementStatus,
  ProfitSharingOrderStatus,
  ProfitSharingReturnStatus,
  ProfitSharingBillStatus,
  ProfitSharingReceiverSnapshot,
  ProfitSharingOrderView,
  ProfitSharingReturnView,
  ProfitSharingBillView,
  ProfitSharingOrderListQuery,
  ProfitSharingReturnListQuery,
  ProfitSharingBillListQuery,
  QueryProfitSharingOrderInput,
  RetryProfitSharingOrderInput,
  QueryProfitSharingReturnInput,
  CreateProfitSharingReturnInput,
  RunProfitSharingBillCheckInput,
  ProfitSharingEngineStatus,
  CreateProfitSharingRuleInput,
  UpdateProfitSharingRuleInput,
  ToggleProfitSharingRuleInput,
  ProfitSharingRuleListQuery,
  ProfitSharingRuleView,
  ProfitSharingLedgerListQuery,
  ProfitSharingLedgerView,
  ProfitSharingLedgerSums,
  GenerateSettlementStatementsInput,
  SettlementStatementListQuery,
  SettlementStatementView,
  SettleStatementOfflineInput,
  ProfitSharingBatchStatus,
  ProfitSharingBatchSettlementMethod,
  ProfitSharingBatchBeneficiary,
  ProfitSharingShareSettleState,
  PreviewSettlementBatchInput,
  CreateSettlementBatchInput,
  SettlementBatchInvoiceFields,
  UpdateSettlementBatchInvoiceInput,
  SubmitSettlementBatchInvoiceInput,
  ReleaseSettlementBatchInput,
  ReleaseSettlementBatchesInput,
  CancelSettlementBatchInput,
  SettlementBatchListQuery,
  StaffSettlementBatchListQuery,
  SettlementBatchCandidateItem,
  SettlementBatchPreview,
  ProfitSharingBatchView,
  ProfitSharingBatchItemView,
  ProfitSharingBatchDetail,
  StaffSettlementBatchSummary,
  StaffSettlementBatchListResult,
  StaffSettlementLedgerStatusFilter,
  StaffSettlementLedgerListQuery,
  StaffSettlementLedgerDetail,
  StaffSettlementLedgerItem,
  StaffSettlementLedgerListResult,
} from './settlement.js';

export {
  SETUP_WIZARD_STATE_KEY,
  SETUP_WIZARD_SIGNAL_WECOM_SESSION_KEY,
  SETUP_PHONE_COVERAGE_THRESHOLD,
  SETUP_VISION_SCENE_KEYS,
  SetupStepStatusSchema,
  SetupStageStatusSchema,
  SETUP_STAGE_KEYS,
  SETUP_STAGES,
  SETUP_STEPS,
  SETUP_STEP_KEYS,
  SETUP_ACCESS_PERMISSIONS,
  canAccessSetup,
  getSetupStepDef,
  getSetupStageDef,
  ITEMCODE_SCOPE_PROBES,
  MONO_ERROR_HINTS,
  SETUP_PROBE_ERROR_HINTS,
  getSetupProbeErrorHint,
  SetupWizardStateSchema,
  SetupConfirmActionSchema,
  SetupRunProbeInputSchema,
  SetupConfirmStepInputSchema,
  parseSetupWizardState,
  applySetupConfirmAction,
  SETUP_CORE_STAGE_TOTAL,
} from './setup-wizard.js';
export type {
  SetupStepStatus,
  SetupStageStatus,
  SetupStageKey,
  SetupStepFieldDef,
  SetupStepDef,
  SetupStageDef,
  ItemcodeScopeProbeDef,
  SetupWizardState,
  SetupConfirmAction,
  SetupRunProbeInput,
  SetupConfirmStepInput,
  SetupProbeError,
  SetupProbeResult,
  SetupStepResult,
  SetupStageResult,
  SetupNextStep,
  SetupStatusResult,
  SetupRunProbeResult,
  SetupConfirmStepResult,
} from './setup-wizard.js';

export {
  DATA_RESET_CONFIRM_TEXT,
  DATA_RESET_GROUPS,
  DATA_RESET_HARD_PROTECTED_TABLES,
  DATA_RESET_TABLE_COMMENTS,
  DATA_RESET_TABLE_GROUP,
  DATA_RESET_RESETTABLE_TABLES,
  DATA_RESET_PRESET_TEST_TABLES,
  isHardProtectedTable,
  isResettableTable,
  isDataResetEnabled,
  computeDataResetClosure,
} from './data-reset.js';
export type {
  DataResetTableDef,
  DataResetGroupDef,
  DataResetForeignKeyEdge,
  DataResetClosure,
  DataResetTableStatus,
  DataResetGroupStatus,
  DataResetStatusResult,
  DataResetTableResult,
  DataResetResult,
} from './data-reset.js';
