import { Prisma } from '@meiliclub/database';
import { z } from 'zod';
import { permissionProcedure, router } from '../../../trpc/trpc';

/**
 * 聚合「客户」视图：Contact LEFT JOIN User ∪ 纯小程序 User。
 * 三端口（KF 客服 / 企微好友 / 小程序）客户统一列表，OneID 归并状态三态标注：
 * - MERGED：Contact 已归并小程序账号（contact.user_id 非空）
 * - CONTACT_ONLY：有 Contact 行未归并（企微/KF 侧客户，待小程序侧补全）
 * - USER_ONLY：纯小程序用户（无任何 Contact 行；mall 通道不懒建 Contact，结构性盲区由本视图覆盖）
 *
 * 列名注意（以 init migration 20260514150455 为准，勿凭记忆）：
 * - contacts 全 snake_case（open_id/union_id/user_id/avatar_url/intent_level/paid_amount_fen/last_active_at/...）
 * - users 混合命名："lastLoginAt"/"avatar"/"createdAt" 等 camelCase 列必须双引号；
 *   openid/unionid/nickname/phone 全小写；points_balance/total_paid_fen snake_case
 */
const MERGE_STATUSES = ['MERGED', 'CONTACT_ONLY', 'USER_ONLY'] as const;

export type MergeStatus = (typeof MERGE_STATUSES)[number];

export interface CustomerAggRow {
  id: string;
  contactId: string | null;
  userId: string | null;
  mergeStatus: MergeStatus;
  nickname: string | null;
  avatarUrl: string | null;
  phone: string | null;
  paidAmountFen: number | null;
  pointsBalance: number | null;
  totalPaidFen: number | null;
  ownerName: string | null;
  ownerEmployeeId: string | null;
  lastActiveAt: Date | null;
  createdAt: Date | null;
  profileSummary: string | null;
  profileUpdatedAt: Date | null;
  tags: unknown;
  metadata: unknown;
}

/** CTE 单源：rows 与 count 两个查询共用（参数化组合，Prisma.Sql 携带自身绑定值） */
function buildAggCte(
  kw: string | null,
  mergeStatus: string | null,
  owner: string | null,
): Prisma.Sql {
  return Prisma.sql`
    SELECT
      c.id                                              AS "id",
      c.id                                              AS "contactId",
      u.id                                              AS "userId",
      CASE WHEN u.id IS NULL THEN 'CONTACT_ONLY' ELSE 'MERGED' END AS "mergeStatus",
      COALESCE(NULLIF(c.nickname, ''), u.nickname)      AS "nickname",
      COALESCE(c.avatar_url, u.avatar)                  AS "avatarUrl",
      COALESCE(NULLIF(c.phone, ''), u.phone)            AS "phone",
      c.paid_amount_fen                                 AS "paidAmountFen",
      u.points_balance                                  AS "pointsBalance",
      u.total_paid_fen                                  AS "totalPaidFen",
      e.name                                            AS "ownerName",
      c.owner_employee_id                               AS "ownerEmployeeId",
      GREATEST(c.last_active_at, u."lastLoginAt")       AS "lastActiveAt",
      c.created_at                                      AS "createdAt",
      c.profile_summary                                 AS "profileSummary",
      c.profile_updated_at                              AS "profileUpdatedAt",
      c.tags                                            AS "tags",
      c.metadata                                        AS "metadata"
    FROM contacts c
    LEFT JOIN users u     ON u.id = c.user_id
    LEFT JOIN employees e ON e.id = c.owner_employee_id
    WHERE ${mergeStatus} IS DISTINCT FROM 'USER_ONLY'
      AND (${kw}::text IS NULL
        OR c.nickname ILIKE ${kw} OR c.phone ILIKE ${kw}
        OR c.union_id ILIKE ${kw} OR c.open_id ILIKE ${kw}
        OR u.nickname ILIKE ${kw} OR u.phone ILIKE ${kw} OR u.unionid ILIKE ${kw})
      AND (${owner}::text IS NULL OR c.owner_employee_id = ${owner})
    UNION ALL
    SELECT
      'u_' || u.id, NULL, u.id, 'USER_ONLY',
      u.nickname, u.avatar, u.phone,
      NULL::integer,
      u.points_balance, u.total_paid_fen,
      NULL::text, NULL::text, u."lastLoginAt", u."createdAt", NULL::text, NULL::timestamptz, NULL::jsonb, NULL::jsonb
    FROM users u
    WHERE NOT EXISTS (SELECT 1 FROM contacts c WHERE c.user_id = u.id)
      AND ${mergeStatus} IS DISTINCT FROM 'MERGED'
      AND ${mergeStatus} IS DISTINCT FROM 'CONTACT_ONLY'
      -- 归属是 Contact 侧维度，筛选它时纯小程序用户无意义，整支排除
      AND ${owner}::text IS NULL
      AND (${kw}::text IS NULL
        OR u.nickname ILIKE ${kw} OR u.phone ILIKE ${kw}
        OR u.unionid ILIKE ${kw} OR u.openid ILIKE ${kw})
  `;
}

export const customerRouter = router({
  list: permissionProcedure('contact', 'read')
    .input(
      z.object({
        page: z.number().int().min(1).optional().default(1),
        limit: z.number().int().min(1).max(100).optional().default(20),
        keyword: z.string().trim().min(1).optional(),
        mergeStatus: z.enum(MERGE_STATUSES).optional(),
        ownerId: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const { page, limit, mergeStatus, ownerId } = input;
      // $queryRaw 不接受 undefined 参数，可选值统一转 null
      const kw = input.keyword ? `%${input.keyword}%` : null;
      const owner = ownerId ?? null;
      const offset = (page - 1) * limit;

      const cte = buildAggCte(kw, mergeStatus ?? null, owner);

      const items = await ctx.prisma.$queryRaw<CustomerAggRow[]>`
        WITH agg AS (${cte})
        SELECT * FROM agg
        ORDER BY "lastActiveAt" DESC NULLS LAST, "createdAt" DESC
        LIMIT ${limit} OFFSET ${offset}
      `;

      const countRows = await ctx.prisma.$queryRaw<{ count: number }[]>`
        WITH agg AS (${cte})
        SELECT COUNT(*)::int AS count FROM agg
      `;

      // 专属美容师（渠道绑定 ACTIVE + storeStaffId 非空）批量补查，避免 N+1
      const userIds = [
        ...new Set(items.map((row) => row.userId).filter((v): v is string => Boolean(v))),
      ];
      type AdvisorBindingRow = {
        userId: string;
        storeId: string | null;
        storeStaffId: string | null;
        storeStaff: { id: string; name: string; employeeId: string | null } | null;
        store: { id: string; name: string } | null;
      };
      const bindings: AdvisorBindingRow[] = userIds.length
        ? await ctx.prisma.channelBinding.findMany({
            where: { userId: { in: userIds }, status: 'ACTIVE' },
            select: {
              userId: true,
              storeId: true,
              storeStaffId: true,
              storeStaff: { select: { id: true, name: true, employeeId: true } },
              store: { select: { id: true, name: true } },
            },
          })
        : [];
      const bindingByUser = new Map<string, AdvisorBindingRow>(bindings.map((b) => [b.userId, b]));

      const enrichedItems = items.map((row) => {
        const binding = row.userId ? bindingByUser.get(row.userId) : undefined;
        const staff = binding?.storeStaffId ? binding.storeStaff : null;
        return {
          ...row,
          hasAdvisor: Boolean(binding?.storeStaffId),
          advisorStaffId: staff?.id ?? null,
          advisorStaffName: staff?.name ?? null,
          advisorStoreId: staff ? (binding?.storeId ?? null) : null,
          advisorStoreName: staff ? (binding?.store?.name ?? null) : null,
          advisorWecomPaired: staff ? staff.employeeId != null : null,
        };
      });

      return { items: enrichedItems, total: countRows[0]?.count ?? 0 };
    }),
});
