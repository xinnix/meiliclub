import { Injectable } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import { CustomerSegmentSpecSchema, type CustomerSegmentSpec } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';

/** 购买口径写死在 SQL 字面量：status IN ('PAID','SHIPPED','COMPLETED') + paid_at 非空（与画像服务 PAID_LIKE_STATUSES 同口径） */

/** 群发可达性：有企微 external_userid 且有归属销售（Phase 2 预检/物化的过滤口径） */
export const REACHABLE_FILTER = Prisma.sql`
  c.external_user_id IS NOT NULL AND c.owner_employee_id IS NOT NULL
`;

/** 分群成员行（listMembers 输出） */
export interface SegmentMemberRow {
  id: string;
  nickname: string | null;
  avatarUrl: string | null;
  phone: string | null;
  gender: number;
  status: string;
  intentLevel: string;
  ownerEmployeeId: string | null;
  ownerName: string | null;
  paidAmountFen: number | null;
  pointsBalance: number | null;
  totalPaidFen: number | null;
  lastActiveAt: Date;
  profileSummary: string | null;
}

/** 按归属分组统计行（countByOwner 输出；群发可达口径） */
export interface SegmentOwnerRow {
  ownerEmployeeId: string;
  ownerName: string | null;
  count: number;
}

/**
 * 把 DSL 条件编译为一个 SQL 布尔片段（纯函数导出供单测）。
 * 主体现：contacts c LEFT JOIN users u（群发对象=企微外部联系人，不复刻聚合页三态 UNION）。
 */
export function buildSegmentCondition(spec: CustomerSegmentSpec): Prisma.Sql {
  const parts: Prisma.Sql[] = spec.conditions.map((cond) => {
    switch (cond.type) {
      case 'keyword': {
        const kw = `%${cond.keyword}%`;
        return Prisma.sql`(c.nickname ILIKE ${kw} OR c.phone ILIKE ${kw})`;
      }
      case 'tag': {
        // tags Json SSOT：jsonb_array_elements 逐项匹配 name（all 语义 = 每个 name 一个 EXISTS）
        return Prisma.join(
          cond.names.map(
            (name) => Prisma.sql`EXISTS (
              SELECT 1 FROM jsonb_array_elements(c.tags) tg
              WHERE tg->>'name' = ${name}
                ${cond.sources?.length ? Prisma.sql`AND tg->>'source' IN (${Prisma.join(cond.sources.map((s) => Prisma.sql`${s}`))})` : Prisma.empty}
            )`,
          ),
          ' AND ',
        );
      }
      case 'purchase': {
        const hasKw = !!(cond.productKeyword || cond.category);
        const kwCond = (() => {
          const fragments: Prisma.Sql[] = [];
          if (cond.productKeyword)
            fragments.push(Prisma.sql`p.name ILIKE ${`%${cond.productKeyword}%`}`);
          if (cond.category) fragments.push(Prisma.sql`p.category ILIKE ${`%${cond.category}%`}`);
          // 空守卫：不限商品（沉睡/复购等生命周期语义）时 fragments 为空，Prisma.join([]) 产出非法 `AND ()`
          return fragments.length ? Prisma.join(fragments, ' OR ') : Prisma.empty;
        })();
        const paidCount = Prisma.sql`(
          SELECT COUNT(*) FROM orders o JOIN products p ON p.id = o.product_id
          WHERE o.contact_id = c.id
            AND o.status IN ('PAID', 'SHIPPED', 'COMPLETED') AND o.paid_at IS NOT NULL
            ${cond.withinDays ? Prisma.sql`AND o.paid_at >= now() - ${cond.withinDays} * interval '1 day'` : Prisma.empty}
            ${cond.minOrderFen !== undefined ? Prisma.sql`AND o.total_amount_fen >= ${cond.minOrderFen}` : Prisma.empty}
            ${hasKw ? Prisma.sql`AND (${kwCond})` : Prisma.empty}
        )`;
        if (cond.exclude) return Prisma.sql`${paidCount} < ${cond.minCount}`;
        // maxCount（至多 N 单，新客/首购语义）：exclude 语义下无意义（shared superRefine 已拦）
        return cond.maxCount !== undefined
          ? Prisma.sql`${paidCount} BETWEEN ${cond.minCount} AND ${cond.maxCount}`
          : Prisma.sql`${paidCount} >= ${cond.minCount}`;
      }
      case 'paidAmount': {
        const fragments: Prisma.Sql[] = [];
        if (cond.minFen !== undefined)
          fragments.push(Prisma.sql`c.paid_amount_fen >= ${cond.minFen}`);
        if (cond.maxFen !== undefined)
          fragments.push(Prisma.sql`c.paid_amount_fen <= ${cond.maxFen}`);
        return Prisma.join(fragments, ' AND ');
      }
      case 'lastActiveWithin':
        return cond.negate
          ? Prisma.sql`c.last_active_at < now() - ${cond.days} * interval '1 day'`
          : Prisma.sql`c.last_active_at >= now() - ${cond.days} * interval '1 day'`;
      case 'gender':
        return Prisma.sql`c.gender = ${cond.value === 'MALE' ? 1 : cond.value === 'FEMALE' ? 2 : 0}`;
      case 'pointsBalance': {
        const fragments: Prisma.Sql[] = [];
        if (cond.min !== undefined) fragments.push(Prisma.sql`u.points_balance >= ${cond.min}`);
        if (cond.max !== undefined) fragments.push(Prisma.sql`u.points_balance <= ${cond.max}`);
        return Prisma.join(fragments, ' AND ');
      }
      case 'totalPaidFen': {
        const fragments: Prisma.Sql[] = [];
        if (cond.min !== undefined) fragments.push(Prisma.sql`u.total_paid_fen >= ${cond.min}`);
        if (cond.max !== undefined) fragments.push(Prisma.sql`u.total_paid_fen <= ${cond.max}`);
        return Prisma.join(fragments, ' AND ');
      }
      case 'intentLevel':
        return Prisma.sql`c.intent_level::text IN (${Prisma.join(cond.values.map((v) => Prisma.sql`${v}`))})`;
      case 'ownerEmployeeId':
        return Prisma.sql`c.owner_employee_id = ${cond.employeeId}`;
      case 'mergeStatus': {
        const hasMerged = cond.values.includes('MERGED');
        const hasContactOnly = cond.values.includes('CONTACT_ONLY');
        if (hasMerged && hasContactOnly) return Prisma.sql`TRUE`;
        return hasMerged ? Prisma.sql`u.id IS NOT NULL` : Prisma.sql`u.id IS NULL`;
      }
    }
  });
  return Prisma.join(parts, ' AND ');
}

/** 基表 + WHERE（条件片段在外层拼，便于 count/list/byOwner 三处复用；e 联表供 ownerName 输出） */
function memberFromWhere(condition: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    FROM contacts c
    LEFT JOIN users u ON u.id = c.user_id
    LEFT JOIN employees e ON e.id = c.owner_employee_id
    WHERE c.status <> 'ARCHIVED' AND (${condition})
  `;
}

/**
 * 客户分群执行器（PRD F11）：DSL → 确定性 SQL。
 * 入口统一 safeParse filterSpec（DB 手改脏数据在此拦截）。
 */
@Injectable()
export class SegmentQueryService {
  constructor(private readonly prisma: PrismaService) {}

  /** 校验并规范化 DSL（抛 zod 错误） */
  parseSpec(filterSpec: unknown): CustomerSegmentSpec {
    return CustomerSegmentSpecSchema.parse(filterSpec);
  }

  /** 分群人数（实时执行 DSL） */
  async countMembers(spec: CustomerSegmentSpec): Promise<number> {
    const condition = buildSegmentCondition(this.parseSpec(spec));
    const rows = await this.prisma.$queryRaw<{ count: number }[]>`
      SELECT COUNT(*)::int AS count ${memberFromWhere(condition)}
    `;
    return rows[0]?.count ?? 0;
  }

  /** 成员分页列表（take 上限 100，列表预览用） */
  async listMembers(
    spec: CustomerSegmentSpec,
    page: number,
    limit: number,
  ): Promise<{ items: SegmentMemberRow[]; total: number }> {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    const condition = buildSegmentCondition(this.parseSpec(spec));
    const from = memberFromWhere(condition);
    const items = await this.prisma.$queryRaw<SegmentMemberRow[]>`
      SELECT
        c.id AS "id",
        c.nickname AS "nickname",
        c.avatar_url AS "avatarUrl",
        c.phone AS "phone",
        c.gender AS "gender",
        c.status::text AS "status",
        c.intent_level::text AS "intentLevel",
        c.owner_employee_id AS "ownerEmployeeId",
        e.name AS "ownerName",
        c.paid_amount_fen AS "paidAmountFen",
        u.points_balance AS "pointsBalance",
        u.total_paid_fen AS "totalPaidFen",
        c.last_active_at AS "lastActiveAt",
        c.profile_summary AS "profileSummary"
      ${from}
      ORDER BY c.last_active_at DESC, c.created_at DESC
      LIMIT ${safeLimit} OFFSET ${(page - 1) * safeLimit}
    `;
    const countRows = await this.prisma.$queryRaw<{ count: number }[]>`
      SELECT COUNT(*)::int AS count ${from}
    `;
    return { items, total: countRows[0]?.count ?? 0 };
  }

  /** 按归属销售分组统计（群发可达口径：有 external_userid 且有归属）；附可达总人数 */
  async countByOwner(spec: CustomerSegmentSpec): Promise<{
    reachableCount: number;
    byOwner: SegmentOwnerRow[];
  }> {
    const condition = buildSegmentCondition(this.parseSpec(spec));
    const rows = await this.prisma.$queryRaw<SegmentOwnerRow[]>`
      SELECT
        c.owner_employee_id AS "ownerEmployeeId",
        e.name AS "ownerName",
        COUNT(*)::int AS count
      ${memberFromWhere(condition)}
      AND ${REACHABLE_FILTER}
      GROUP BY c.owner_employee_id, e.name
      ORDER BY count DESC
    `;
    const reachableCount = rows.reduce((sum, r) => sum + r.count, 0);
    return { reachableCount, byOwner: rows };
  }

  /**
   * 物化群发目标 external_userid 列表（群发可达口径 + 排除名单 + cap 上限）。
   * dispatch 时实时执行 DSL——分群成员永不落快照（保存时的人数只是展示缓存）。
   */
  async materializeExternalUserIds(
    spec: CustomerSegmentSpec,
    options: { cap: number; excludeExternalUserids?: string[] },
  ): Promise<string[]> {
    const condition = buildSegmentCondition(this.parseSpec(spec));
    const exclude = options.excludeExternalUserids ?? [];
    const rows = await this.prisma.$queryRaw<{ externalUserId: string }[]>`
      SELECT c.external_user_id AS "externalUserId"
      ${memberFromWhere(condition)}
      AND ${REACHABLE_FILTER}
      ${exclude.length ? Prisma.sql`AND c.external_user_id NOT IN (${Prisma.join(exclude.map((id) => Prisma.sql`${id}`))})` : Prisma.empty}
      ORDER BY c.last_active_at DESC
      LIMIT ${options.cap}
    `;
    return rows.map((r) => r.externalUserId);
  }
}
