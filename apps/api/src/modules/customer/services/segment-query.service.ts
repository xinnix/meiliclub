import { Injectable } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import {
  CustomerSegmentSpecSchema,
  normalizeSegmentSpec,
  type CustomerSegmentSpec,
  type SegmentCondition,
  type SegmentRuleNode,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { buildSegmentWarnings } from './segment-warnings';
import { buildSegmentCsv, type SegmentExportRow } from './segment-export';

/** 购买口径写死在 SQL 字面量：status IN ('PAID','SHIPPED','COMPLETED') + paid_at 非空（与画像服务 PAID_LIKE_STATUSES 同口径） */

/** 群发可达性：有企微 external_userid 且有归属销售（Phase 2 预检/物化的过滤口径） */
export const REACHABLE_FILTER = Prisma.sql`
  c.external_user_id IS NOT NULL AND c.owner_employee_id IS NOT NULL
`;

/**
 * 订单归人口径（P0 修复）：Contact 侧（KF/客服建单）或 OneID 归并后的 User 侧（小程序/门店/兑换单）。
 * Order.contactId 可空、小程序单只写 userId → 只按 contact_id 匹配会漏掉全部小程序订单。
 */
export const ORDER_PERSON_FILTER = Prisma.sql`
  (o.contact_id = c.id OR (c.user_id IS NOT NULL AND o.user_id = c.user_id))
`;

/**
 * 「累计消费」统一订单聚合口径（P0 修复）：全渠道已支付订单 Σ(total_amount_fen - 退款金额)。
 * 覆盖 KF 单（contact_id）、小程序/门店/兑换单（user_id）；缺失行按 0 计，不再受 Contact.paidAmountFen 空值影响。
 */
export const TOTAL_PAID_SQL = Prisma.sql`(
  SELECT COALESCE(SUM(o.total_amount_fen - COALESCE(o.refund_amount_fen, 0)), 0)
  FROM orders o
  WHERE ${ORDER_PERSON_FILTER}
    AND o.status IN ('PAID', 'SHIPPED', 'COMPLETED')
    AND o.paid_at IS NOT NULL
)`;

/** 最近活跃口径（P0 修复）：合并企微侧 Contact.lastActiveAt 与小程序侧 User.lastLoginAt（PG GREATEST 忽略 NULL） */
export const LAST_ACTIVE_SQL = Prisma.sql`GREATEST(c.last_active_at, u."lastLoginAt")`;

/** 分群成员行（listMembers/preview 输出） */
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

/** 预览统计（三口径：全部命中 / 群发可达 / 可发券） */
export interface SegmentPreviewStats {
  total: number;
  reachableCount: number;
  couponableCount: number;
}

/** 单字段模糊匹配：商品名；品类同时兼容 Product.category 冗余文本与 ProductCategory.name */
function buildGoodsMatch(cond: Extract<SegmentCondition, { type: 'purchase' }>): Prisma.Sql {
  const fragments: Prisma.Sql[] = [];
  if (cond.productKeyword) {
    fragments.push(Prisma.sql`p.name ILIKE ${`%${cond.productKeyword}%`}`);
  }
  if (cond.category) {
    const cat = `%${cond.category}%`;
    fragments.push(Prisma.sql`p.category ILIKE ${cat} OR pc.name ILIKE ${cat}`);
  }
  return Prisma.join(fragments, ' OR ');
}

/**
 * 把单条 DSL 条件编译为 SQL 布尔片段（纯函数导出供单测/集成测试）。
 * 依赖外层基表别名 c（contacts）、u（users）、e（employees）。
 */
export function buildSingleCondition(cond: SegmentCondition): Prisma.Sql {
  switch (cond.type) {
    case 'keyword': {
      const kw = `%${cond.keyword}%`;
      // P0：补搜归并 User 侧昵称/手机/unionid/openid 与 Contact 侧 union_id/open_id
      return Prisma.sql`(
        c.nickname ILIKE ${kw} OR c.phone ILIKE ${kw}
        OR c.union_id ILIKE ${kw} OR c.open_id ILIKE ${kw}
        OR u.nickname ILIKE ${kw} OR u.phone ILIKE ${kw}
        OR u.unionid ILIKE ${kw} OR u.openid ILIKE ${kw}
      )`;
    }
    case 'tag': {
      // P0 修复：match='any' 用 OR（原实现忽略 match 恒按 AND 执行）
      const joiner = cond.match === 'all' ? ' AND ' : ' OR ';
      const sourceFilter = cond.sources?.length
        ? Prisma.sql`AND tg->>'source' IN (${Prisma.join(cond.sources.map((s) => Prisma.sql`${s}`))})`
        : Prisma.empty;
      return Prisma.sql`(${Prisma.join(
        cond.names.map(
          (name) => Prisma.sql`EXISTS (
            SELECT 1 FROM jsonb_array_elements(c.tags) tg
            WHERE tg->>'name' = ${name} ${sourceFilter}
          )`,
        ),
        joiner,
      )})`;
    }
    case 'purchase': {
      const hasGoods = !!(cond.productKeyword || cond.category);
      // P0：商品维度改查 order_items 明细（旧单无明细时回退 orders.product_id 冗余首商品）；
      // 不限商品时不 JOIN products，避免 INNER JOIN 把无 product_id 的兑换单排除。
      const goodsFilter = hasGoods
        ? Prisma.sql`AND (
            EXISTS (
              SELECT 1 FROM order_items oi
              JOIN products p ON p.id = oi.product_id
              LEFT JOIN product_categories pc ON pc.id = p.category_id
              WHERE oi.order_id = o.id AND (${buildGoodsMatch(cond)})
            )
            OR (
              NOT EXISTS (SELECT 1 FROM order_items oi2 WHERE oi2.order_id = o.id)
              AND o.product_id IS NOT NULL
              AND EXISTS (
                SELECT 1 FROM products p
                LEFT JOIN product_categories pc ON pc.id = p.category_id
                WHERE p.id = o.product_id AND (${buildGoodsMatch(cond)})
              )
            )
          )`
        : Prisma.empty;

      const extra: Prisma.Sql[] = [];
      if (cond.withinDays) {
        extra.push(Prisma.sql`AND o.paid_at >= now() - ${cond.withinDays} * interval '1 day'`);
      }
      if (cond.minOrderFen !== undefined) {
        extra.push(Prisma.sql`AND o.total_amount_fen >= ${cond.minOrderFen}`);
      }
      if (cond.orderSources?.length) {
        extra.push(
          Prisma.sql`AND o.source::text IN (${Prisma.join(cond.orderSources.map((s) => Prisma.sql`${s}`))})`,
        );
      }
      if (cond.storeIds?.length) {
        const stores = Prisma.join(cond.storeIds.map((s) => Prisma.sql`${s}`));
        extra.push(
          Prisma.sql`AND (o.store_id IN (${stores}) OR o.attribution_store_id IN (${stores}))`,
        );
      }
      const extraSql = extra.length ? Prisma.join(extra, ' ') : Prisma.empty;
      const paidCount = Prisma.sql`(
        SELECT COUNT(*) FROM orders o
        WHERE ${ORDER_PERSON_FILTER}
          AND o.status IN ('PAID', 'SHIPPED', 'COMPLETED') AND o.paid_at IS NOT NULL
          ${extraSql}
          ${goodsFilter}
      )`;
      if (cond.exclude) return Prisma.sql`${paidCount} < ${cond.minCount}`;
      // maxCount（至多 N 单，新客/首购语义）：exclude 语义下无意义（shared superRefine 已拦）
      return cond.maxCount !== undefined
        ? Prisma.sql`${paidCount} BETWEEN ${cond.minCount} AND ${cond.maxCount}`
        : Prisma.sql`${paidCount} >= ${cond.minCount}`;
    }
    case 'paidAmount': {
      // P0：全渠道订单聚合口径（非 Contact.paidAmountFen 空值字段）；结果恒非 NULL
      const fragments: Prisma.Sql[] = [];
      if (cond.minFen !== undefined) {
        fragments.push(Prisma.sql`${TOTAL_PAID_SQL} >= ${cond.minFen}`);
      }
      if (cond.maxFen !== undefined) {
        fragments.push(Prisma.sql`${TOTAL_PAID_SQL} <= ${cond.maxFen}`);
      }
      return fragments.length ? Prisma.join(fragments, ' AND ') : Prisma.sql`TRUE`;
    }
    case 'lastActiveWithin':
      return cond.negate
        ? Prisma.sql`${LAST_ACTIVE_SQL} < now() - ${cond.days} * interval '1 day'`
        : Prisma.sql`${LAST_ACTIVE_SQL} >= now() - ${cond.days} * interval '1 day'`;
    case 'gender':
      return Prisma.sql`c.gender = ${cond.value === 'MALE' ? 1 : cond.value === 'FEMALE' ? 2 : 0}`;
    case 'pointsBalance': {
      // NULL（未归并）按 0 计，区间语义明确
      const fragments: Prisma.Sql[] = [];
      if (cond.min !== undefined) {
        fragments.push(Prisma.sql`COALESCE(u.points_balance, 0) >= ${cond.min}`);
      }
      if (cond.max !== undefined) {
        fragments.push(Prisma.sql`COALESCE(u.points_balance, 0) <= ${cond.max}`);
      }
      return fragments.length ? Prisma.join(fragments, ' AND ') : Prisma.sql`TRUE`;
    }
    case 'totalPaidFen': {
      const fragments: Prisma.Sql[] = [];
      if (cond.min !== undefined) {
        fragments.push(Prisma.sql`COALESCE(u.total_paid_fen, 0) >= ${cond.min}`);
      }
      if (cond.max !== undefined) {
        fragments.push(Prisma.sql`COALESCE(u.total_paid_fen, 0) <= ${cond.max}`);
      }
      return fragments.length ? Prisma.join(fragments, ' AND ') : Prisma.sql`TRUE`;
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
    case 'storeBinding': {
      // ChannelBinding 按归并后的 User（c.user_id = cb.user_id）关联；未归并客户视为未绑定
      const filters: Prisma.Sql[] = [];
      if (cond.storeIds?.length) {
        filters.push(
          Prisma.sql`AND cb.store_id IN (${Prisma.join(cond.storeIds.map((s) => Prisma.sql`${s}`))})`,
        );
      }
      if (cond.staffIds?.length) {
        filters.push(
          Prisma.sql`AND cb.store_staff_id IN (${Prisma.join(cond.staffIds.map((s) => Prisma.sql`${s}`))})`,
        );
      }
      const extra = filters.length ? Prisma.join(filters, ' ') : Prisma.empty;
      const exists = Prisma.sql`EXISTS (
        SELECT 1 FROM channel_bindings cb
        WHERE cb.user_id = c.user_id AND cb.status = 'ACTIVE' ${extra}
      )`;
      return cond.bound ? exists : Prisma.sql`NOT ${exists}`;
    }
    case 'utm': {
      const col =
        cond.field === 'source'
          ? Prisma.sql`c.utm_source`
          : cond.field === 'medium'
            ? Prisma.sql`c.utm_medium`
            : cond.field === 'campaign'
              ? Prisma.sql`c.utm_campaign`
              : Prisma.sql`c.utm_content`;
      return Prisma.sql`${col} IN (${Prisma.join(cond.values.map((v) => Prisma.sql`${v}`))})`;
    }
    case 'createdAt': {
      const parts: Prisma.Sql[] = [];
      if (cond.from !== undefined) {
        parts.push(Prisma.sql`c.created_at >= ${cond.from}::timestamptz`);
      }
      if (cond.to !== undefined) {
        parts.push(Prisma.sql`c.created_at <= ${cond.to}::timestamptz`);
      }
      return parts.length ? Prisma.join(parts, ' AND ') : Prisma.sql`TRUE`;
    }
    case 'coupon': {
      // 券归属三通道：contactId（企微侧发卡）/ userId（营销发券）/ claimedUserId（领取绑定）
      const person = Prisma.sql`(
        cp.contact_id = c.id
        OR (c.user_id IS NOT NULL AND (cp.claimed_user_id = c.user_id OR cp.user_id = c.user_id))
      )`;
      const stateSql =
        cond.state === 'UNUSED'
          ? Prisma.sql`cp.status = 'ISSUED'`
          : cond.state === 'REDEEMED'
            ? Prisma.sql`(cp.status = 'REDEEMED' OR cp.redeemed_at IS NOT NULL)`
            : Prisma.sql`cp.status IN ('ISSUED', 'REDEEMED')`;
      const filters: Prisma.Sql[] = [Prisma.sql`AND ${stateSql}`];
      if (cond.templateIds?.length) {
        filters.push(
          Prisma.sql`AND cp.template_id IN (${Prisma.join(cond.templateIds.map((t) => Prisma.sql`${t}`))})`,
        );
      }
      if (cond.withinDays) {
        const timeCol =
          cond.state === 'REDEEMED' ? Prisma.sql`cp.redeemed_at` : Prisma.sql`cp.created_at`;
        filters.push(Prisma.sql`AND ${timeCol} >= now() - ${cond.withinDays} * interval '1 day'`);
      }
      return Prisma.sql`EXISTS (
        SELECT 1 FROM coupons cp
        WHERE ${person}
          ${Prisma.join(filters, ' ')}
      )`;
    }
    case 'memberLevel':
      return Prisma.sql`u.level_id IN (${Prisma.join(cond.levelIds.map((l) => Prisma.sql`${l}`))})`;
    default:
      return Prisma.sql`TRUE`;
  }
}

/** 递归编译条件组树（AND/OR 嵌套，V1 遗留数组归一化为 AND 根组） */
function buildRuleNode(node: SegmentRuleNode): Prisma.Sql {
  if ('combinator' in node) {
    const parts = node.children.map((child) => buildRuleNode(child));
    return Prisma.sql`(${Prisma.join(parts, node.combinator === 'AND' ? ' AND ' : ' OR ')})`;
  }
  return buildSingleCondition(node);
}

/**
 * 把分群 DSL（V1 平面 / V2 条件组树）编译为 SQL 布尔片段（纯函数导出供单测/集成测试）。
 * 主体现：contacts c LEFT JOIN users u（群发对象=企微外部联系人，不复刻聚合页三态 UNION）。
 */
export function buildSegmentCondition(spec: CustomerSegmentSpec): Prisma.Sql {
  return buildRuleNode(normalizeSegmentSpec(spec));
}

/** 基表 + WHERE（条件片段在外层拼，便于 count/list/byOwner 三处复用；e 联表供 ownerName 输出） */
export function buildMemberFromWhere(condition: Prisma.Sql): Prisma.Sql {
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
      SELECT COUNT(*)::int AS count ${buildMemberFromWhere(condition)}
    `;
    return rows[0]?.count ?? 0;
  }

  /** 三口径统计：全部命中 / 群发可达（external_userid+归属）/ 可发券（已归并 userId） */
  async countPreviewStats(spec: CustomerSegmentSpec): Promise<SegmentPreviewStats> {
    const condition = buildSegmentCondition(this.parseSpec(spec));
    const rows = await this.prisma.$queryRaw<SegmentPreviewStats[]>`
      SELECT
        COUNT(*)::int AS "total",
        COUNT(*) FILTER (WHERE ${REACHABLE_FILTER})::int AS "reachableCount",
        COUNT(*) FILTER (WHERE u.id IS NOT NULL)::int AS "couponableCount"
      ${buildMemberFromWhere(condition)}
    `;
    return rows[0] ?? { total: 0, reachableCount: 0, couponableCount: 0 };
  }

  private async queryItems(
    condition: Prisma.Sql,
    page: number,
    limit: number,
  ): Promise<SegmentMemberRow[]> {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    return this.prisma.$queryRaw<SegmentMemberRow[]>`
      SELECT
        c.id AS "id",
        COALESCE(NULLIF(c.nickname, ''), u.nickname) AS "nickname",
        c.avatar_url AS "avatarUrl",
        COALESCE(NULLIF(c.phone, ''), u.phone) AS "phone",
        c.gender AS "gender",
        c.status::text AS "status",
        c.intent_level::text AS "intentLevel",
        c.owner_employee_id AS "ownerEmployeeId",
        e.name AS "ownerName",
        (${TOTAL_PAID_SQL})::int AS "paidAmountFen",
        u.points_balance AS "pointsBalance",
        u.total_paid_fen AS "totalPaidFen",
        ${LAST_ACTIVE_SQL} AS "lastActiveAt",
        c.profile_summary AS "profileSummary"
      ${buildMemberFromWhere(condition)}
      ORDER BY ${LAST_ACTIVE_SQL} DESC, c.created_at DESC
      LIMIT ${safeLimit} OFFSET ${(page - 1) * safeLimit}
    `;
  }

  /** 成员分页列表（take 上限 100，列表预览用） */
  async listMembers(
    spec: CustomerSegmentSpec,
    page: number,
    limit: number,
  ): Promise<{ items: SegmentMemberRow[]; total: number }> {
    const condition = buildSegmentCondition(this.parseSpec(spec));
    const items = await this.queryItems(condition, page, limit);
    const countRows = await this.prisma.$queryRaw<{ count: number }[]>`
      SELECT COUNT(*)::int AS count ${buildMemberFromWhere(condition)}
    `;
    return { items, total: countRows[0]?.count ?? 0 };
  }

  /** 预览：成员分页 + 三口径统计 + 数据缺口 warning（性别存量未回填等） */
  async preview(
    spec: CustomerSegmentSpec,
    page: number,
    limit: number,
  ): Promise<{ items: SegmentMemberRow[]; warnings: string[] } & SegmentPreviewStats> {
    const parsed = this.parseSpec(spec);
    const condition = buildSegmentCondition(parsed);
    const [items, stats, warnings] = await Promise.all([
      this.queryItems(condition, page, limit),
      this.countPreviewStats(parsed),
      buildSegmentWarnings(this.prisma, parsed),
    ]);
    return { items, ...stats, warnings };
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
      ${buildMemberFromWhere(condition)}
      AND ${REACHABLE_FILTER}
      GROUP BY c.owner_employee_id, e.name
      ORDER BY count DESC
    `;
    const reachableCount = rows.reduce((sum, r) => sum + r.count, 0);
    return { reachableCount, byOwner: rows };
  }

  /** 命中成员中已归并小程序账号的 userId 列表（发券复用 coupon.grantBatch；上限 1 万） */
  async memberUserIds(
    spec: CustomerSegmentSpec,
    cap = 10_000,
  ): Promise<{ userIds: string[]; total: number; truncated: boolean }> {
    const parsed = this.parseSpec(spec);
    const condition = buildSegmentCondition(parsed);
    const safeCap = Math.min(Math.max(1, cap), 10_000);
    const rows = await this.prisma.$queryRaw<{ userId: string }[]>`
      SELECT DISTINCT u.id AS "userId"
      ${buildMemberFromWhere(condition)}
      AND u.id IS NOT NULL
      ORDER BY u.id
      LIMIT ${safeCap}
    `;
    const stats = await this.countPreviewStats(parsed);
    return {
      userIds: rows.map((r) => r.userId),
      total: stats.couponableCount,
      truncated: stats.couponableCount > rows.length,
    };
  }

  /** 导出 CSV（实时执行，上限 1 万行；超限返回 truncated=true 由前端提示收窄条件） */
  async exportCsv(
    spec: CustomerSegmentSpec,
    cap = 10_000,
  ): Promise<{ csv: string; rowCount: number; total: number; truncated: boolean }> {
    const parsed = this.parseSpec(spec);
    const condition = buildSegmentCondition(parsed);
    const safeCap = Math.min(Math.max(1, cap), 10_000);
    const rows = await this.prisma.$queryRaw<SegmentExportRow[]>`
      SELECT
        c.id AS "contactId",
        CASE WHEN u.id IS NULL THEN 'CONTACT_ONLY' ELSE 'MERGED' END AS "mergeStatus",
        COALESCE(NULLIF(c.nickname, ''), u.nickname) AS "nickname",
        c.gender AS "gender",
        COALESCE(NULLIF(c.phone, ''), u.phone) AS "phone",
        e.name AS "ownerName",
        c.tags AS "tags",
        c.external_user_id AS "externalUserId",
        c.user_id AS "userId",
        c.intent_level::text AS "intentLevel",
        (${TOTAL_PAID_SQL})::int AS "paidTotalFen",
        u.points_balance AS "pointsBalance",
        ${LAST_ACTIVE_SQL} AS "lastActiveAt",
        c.created_at AS "createdAt"
      ${buildMemberFromWhere(condition)}
      ORDER BY ${LAST_ACTIVE_SQL} DESC, c.created_at DESC
      LIMIT ${safeCap}
    `;
    const stats = await this.countPreviewStats(parsed);
    return {
      csv: buildSegmentCsv(rows),
      rowCount: rows.length,
      total: stats.total,
      truncated: stats.total > rows.length,
    };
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
      ${buildMemberFromWhere(condition)}
      AND ${REACHABLE_FILTER}
      ${exclude.length ? Prisma.sql`AND c.external_user_id NOT IN (${Prisma.join(exclude.map((id) => Prisma.sql`${id}`))})` : Prisma.empty}
      ORDER BY c.last_active_at DESC
      LIMIT ${options.cap}
    `;
    return rows.map((r) => r.externalUserId);
  }
}
