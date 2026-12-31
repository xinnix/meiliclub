import { z } from 'zod';

/**
 * 组织人员主数据收口 P1：mono → 商城 `org.projection` 投影事件载荷契约（两仓 SSOT）。
 *
 * 口径：Mono 是组织/人员唯一真理源；personExtId(base_person.id) 是跨系统主键。
 * mono 复用现有出站 open_notify_outbox 投递到 /api/open/itemcode/events（HMAC 同源）。
 * 商城只更新 mono 管辖字段，绝不覆盖本地顾问属性；冲突进人工清单不猜。
 */
export const ORG_PROJECTION_EVENT_TYPE = 'org.projection';

export const OrgProjectionMemberSchema = z.looseObject({
  /** 一物一码人员主档 base_person.id（跨系统主键） */
  personExtId: z.number().int().positive().nullable(),
  name: z.string().min(1),
  phone: z.string().nullable(),
  wecomUserid: z.string().nullable(),
  title: z.string().nullable(),
  /** 'admin' | 'expert' | 'guide' */
  roles: z.array(z.string()),
  /** 1 在职 / 0 离职、停用 */
  status: z.union([z.literal(0), z.literal(1)]),
  /** 一物一码 user_expert.id → channel_store_staff.external_id */
  expertExtIds: z.array(z.number().int()),
  guideExtIds: z.array(z.number().int()),
  staffExtIds: z.array(z.number().int()),
  baseUserIds: z.array(z.number().int()),
  /** 门店 dealer_dealer.id → stores.external_id */
  storeExternalIds: z.array(z.number().int()),
  dealerExternalIds: z.array(z.number().int()),
  wecomDeptIds: z.array(z.string()),
});
export type OrgProjectionMember = z.infer<typeof OrgProjectionMemberSchema>;

export const OrgProjectionPayloadSchema = z.looseObject({
  /** 单调版本；<= 已应用版本则跳过（幂等） */
  revision: z.string().min(1),
  /** ISO 生成时刻 */
  generatedAt: z.string().min(1),
  /** true=全量快照：仅处理显式列出成员，不删除/不停用未列出者（仅记日志） */
  full: z.boolean(),
  members: z.array(OrgProjectionMemberSchema),
});
export type OrgProjectionPayload = z.infer<typeof OrgProjectionPayloadSchema>;
