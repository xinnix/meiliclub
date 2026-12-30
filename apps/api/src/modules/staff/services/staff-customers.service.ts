import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import type {
  ContactMemoryType,
  StaffCustomerDetailResponse,
  StaffCustomerItemcodeRow,
  StaffCustomerListQuery,
  StaffCustomerListResponse,
  StaffCustomerMemoryCreateInput,
  StaffCustomerMemoryRow,
  StaffCustomerRow,
} from '@meiliclub/shared';
import {
  COPILOT_TASK_TYPE_META,
  maskPhone,
  sanitizeCustomerName,
  scrubWechatPlaceholder,
  STAFF_COUPON_STATUS_LABELS,
  STAFF_MEMORY_STATUS_LABELS,
  STAFF_MEMORY_TABOO_HINT,
  STAFF_ORDER_STATUS_LABELS,
  STAFF_TASK_STATUS_LABELS,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { ContactMemoryService } from '../../contact-memory/services/contact-memory.service';
import { StaffMonoClientService } from './staff-mono-client.service';
import { StaffAgentAuditService } from './staff-agent-audit.service';
import { StaffCustomerScopeService } from './staff-customer-scope.service';
import { StaffTaskScopeService } from './staff-task-scope.service';
import type { StaffIdentity } from '../staff.tokens';

/** 主题词缺省值（type 中文标签；同类型速记同键改写——upsert 语义，写注释即更正） */
const MEMORY_SUBJECT_DEFAULTS: Record<ContactMemoryType, string> = {
  PREFERENCE: '偏好',
  TABOO: '禁忌',
  CYCLE: '周期',
  HISTORY: '历史',
  CONTEXT: '场景',
  AUTHORIZATION: '授权',
};

/** 列表行 select（User 主档；等级/绑定/最近订单按页批量解析，控制查询数） */
const CUSTOMER_SELECT = {
  id: true,
  nickname: true,
  phone: true,
  pointsBalance: true,
  levelId: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

/**
 * 员工端顾客面（M3-C，方案 §四）：列表 / 全貌详情 / 拨号 / 记忆。
 * - 范围：StaffCustomerScopeService（绑定 ∪ 企微归属并集；HQ 全量；越权 404 不泄露存在性）；
 * - 手机号红线：列表/详情一律打码出口；真实号码仅拨号端点返回并写审计行（summary 不落明文）；
 * - 记忆：手写直落 ACTIVE（拍板 4，sourceType=staffapp）；AI save_memory 待确认
 *   （NEEDS_REVIEW + staff_agent_actions PENDING），确认后才可注入。
 */
@Injectable()
export class StaffCustomersService {
  private readonly logger = new Logger(StaffCustomersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: StaffCustomerScopeService,
    private readonly taskScope: StaffTaskScopeService,
    private readonly memories: ContactMemoryService,
    private readonly monoClient: StaffMonoClientService,
    private readonly audit: StaffAgentAuditService,
  ) {}

  // ============================================
  // 列表：GET /customers?search=&page=&pageSize=
  // ============================================

  async list(
    staff: StaffIdentity,
    query: StaffCustomerListQuery,
  ): Promise<StaffCustomerListResponse> {
    const scope = await this.scope.resolveListScope(staff);
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      ...(scope.userIds ? { id: { in: scope.userIds } } : {}),
      ...buildSearchWhere(query.search),
    };
    const skip = (query.page - 1) * query.pageSize;

    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.pageSize,
        select: CUSTOMER_SELECT,
      }),
      this.prisma.user.count({ where }),
    ]);

    const [byId, contactByUser] = await Promise.all([
      this.decorateRows(rows.map((r) => r.id)),
      this.loadContactFallbacks(rows.map((r) => r.id)),
    ]);
    const data: StaffCustomerRow[] = rows.map((r) => {
      const extra = byId.get(r.id);
      const identity = resolveCustomerIdentity(r, contactByUser.get(r.id));
      return {
        id: r.id,
        nickname: identity.nickname,
        phoneMasked: identity.phoneMasked,
        levelName: extra?.levelName ?? null,
        pointsBalance: r.pointsBalance,
        boundStoreName: extra?.boundStoreName ?? null,
        boundBeauticianName: extra?.boundBeauticianName ?? null,
        lastOrderAt: extra?.lastOrderAt ?? null,
      };
    });

    return {
      data,
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.ceil(total / query.pageSize),
    };
  }

  /** 按页批量解析等级名/绑定店/美容师/最近订单时间（每区一查，不追求单 SQL） */
  private async decorateRows(ids: string[]): Promise<
    Map<
      string,
      {
        levelName: string | null;
        boundStoreName: string | null;
        boundBeauticianName: string | null;
        lastOrderAt: string | null;
      }
    >
  > {
    type DecoratedRow = {
      levelName: string | null;
      boundStoreName: string | null;
      boundBeauticianName: string | null;
      lastOrderAt: string | null;
    };
    const out = new Map<string, DecoratedRow>();
    if (!ids.length) return out;
    for (const id of ids) {
      out.set(id, {
        levelName: null,
        boundStoreName: null,
        boundBeauticianName: null,
        lastOrderAt: null,
      });
    }

    const [levels, bindings, orders] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: ids }, levelId: { not: null } },
        select: { id: true, level: { select: { name: true } } },
      }),
      this.prisma.channelBinding.findMany({
        where: { userId: { in: ids }, status: 'ACTIVE' },
        select: {
          userId: true,
          createdAt: true,
          store: { select: { name: true } },
          storeStaff: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.order.groupBy({
        by: ['userId'],
        where: { userId: { in: ids } },
        _max: { createdAt: true },
      }),
    ]);

    for (const u of levels) {
      const row = out.get(u.id);
      if (row && u.level) row.levelName = u.level.name;
    }
    // 同用户多条 ACTIVE 不会发生（partial unique），取首条即最新
    for (const b of bindings) {
      const row = out.get(b.userId);
      if (!row) continue;
      row.boundStoreName = b.store?.name ?? null;
      row.boundBeauticianName = b.storeStaff?.name ?? null;
    }
    for (const g of orders) {
      const row = g.userId ? out.get(g.userId) : undefined;
      if (row && g._max.createdAt) row.lastOrderAt = g._max.createdAt.toISOString();
    }
    return out;
  }

  /**
   * 按页批量解析 Contact 侧企微资料回退（同 userId 可能多条：按最近活跃倒序取首个非空昵称/手机号）
   */
  private async loadContactFallbacks(
    ids: string[],
  ): Promise<Map<string, { nickname: string | null; phone: string | null }>> {
    const out = new Map<string, { nickname: string | null; phone: string | null }>();
    if (!ids.length) return out;
    const contacts = await this.prisma.contact.findMany({
      where: { userId: { in: ids } },
      select: { userId: true, nickname: true, phone: true },
      orderBy: { lastActiveAt: 'desc' },
    });
    for (const contact of contacts) {
      if (!contact.userId) continue;
      const prev = out.get(contact.userId) ?? { nickname: null, phone: null };
      if (!prev.nickname && contact.nickname?.trim()) prev.nickname = contact.nickname.trim();
      if (!prev.phone && contact.phone?.trim()) prev.phone = contact.phone.trim();
      out.set(contact.userId, prev);
    }
    return out;
  }

  // ============================================
  // 企微 externalUserId → 小程序顾客 userId：GET /customers/by-external/:externalUserId
  // ============================================

  /**
   * 聊天工具栏入口解析：external_userid → Contact.userId（detail 页 id）。
   * 未关联小程序账号 / 范围外统一 404，不泄露存在性。
   */
  async resolveByExternalUserId(
    staff: StaffIdentity,
    externalUserId: string,
  ): Promise<{ userId: string }> {
    const contact = await this.prisma.contact.findUnique({
      where: { externalUserId },
      select: { userId: true },
    });
    if (!contact?.userId) throw new NotFoundException('该顾客尚未关联小程序账号');
    await this.scope.assertDetailAccess(staff, contact.userId);
    return { userId: contact.userId };
  }

  // ============================================
  // 全貌详情：GET /customers/:id
  // ============================================

  async detail(staff: StaffIdentity, id: string): Promise<StaffCustomerDetailResponse> {
    await this.scope.assertDetailAccess(staff, id);

    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { ...CUSTOMER_SELECT, level: { select: { name: true } } },
    });
    if (!user) throw new NotFoundException('顾客不存在');

    // 每区一查（方案 §四：控制查询数，不追求单 SQL）
    const [binding, recentOrders, coupons, skinReport, contacts] = await Promise.all([
      this.prisma.channelBinding.findFirst({
        where: { userId: id, status: 'ACTIVE' },
        orderBy: { createdAt: 'desc' },
        select: {
          createdAt: true,
          store: { select: { name: true } },
          storeStaff: { select: { name: true } },
        },
      }),
      this.prisma.order.findMany({
        where: { userId: id },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          orderNo: true,
          status: true,
          totalAmountFen: true,
          createdAt: true,
          product: { select: { name: true } },
          items: { select: { quantity: true, product: { select: { name: true } } } },
        },
      }),
      this.prisma.coupon.findMany({
        where: { OR: [{ userId: id }, { claimedUserId: id }] },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: {
          status: true,
          redeemedAt: true,
          template: { select: { name: true } },
          claimedStore: { select: { name: true } },
        },
      }),
      this.prisma.skinReport.findFirst({
        where: { userId: id },
        orderBy: { reportedAt: 'desc' },
        select: { reportedAt: true, skinType: true, concerns: true, summary: true },
      }),
      this.prisma.contact.findMany({
        where: { userId: id },
        select: { id: true, nickname: true, phone: true, externalUserId: true },
        orderBy: { lastActiveAt: 'desc' },
      }),
    ]);

    const contactIds = contacts.map((c) => c.id);
    const contactFallback = pickContactFallback(contacts);
    const [memoryRows, taskRows, itemcode] = await Promise.all([
      this.prisma.contactMemory.findMany({
        where: {
          OR: [{ userId: id }, ...(contactIds.length ? [{ contactId: { in: contactIds } }] : [])],
          status: { in: ['ACTIVE', 'NEEDS_REVIEW'] },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.copilotTask.findMany({
        where: { AND: [this.taskScope.build(staff), { userId: id }] },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { id: true, taskType: true, title: true, status: true, createdAt: true },
      }),
      this.loadItemcodeActivity(staff, user.phone),
    ]);

    const identity = resolveCustomerIdentity(user, contactFallback);
    const profile: StaffCustomerDetailResponse['profile'] = {
      id: user.id,
      nickname: identity.nickname,
      phoneMasked: identity.phoneMasked,
      levelName: user.level?.name ?? null,
      pointsBalance: user.pointsBalance,
      boundStoreName: binding?.store?.name ?? null,
      boundBeauticianName: binding?.storeStaff?.name ?? null,
      lastOrderAt: recentOrders[0]?.createdAt.toISOString() ?? null,
      boundAt: binding?.createdAt.toISOString() ?? null,
    };

    return {
      profile,
      recentOrders: recentOrders.map((o) => ({
        id: o.id,
        orderNo: o.orderNo,
        statusLabel: STAFF_ORDER_STATUS_LABELS[o.status] ?? String(o.status),
        paidFen: o.totalAmountFen,
        createdAt: o.createdAt.toISOString(),
        itemSummary: buildItemSummary(o.items, o.product?.name ?? null),
      })),
      coupons: coupons.map((c) => ({
        title: c.template.name,
        statusLabel: STAFF_COUPON_STATUS_LABELS[c.status] ?? String(c.status),
        storeName: c.claimedStore?.name ?? null,
        redeemedAt: c.redeemedAt?.toISOString() ?? null,
      })),
      skinSummary:
        skinReport == null
          ? null
          : {
              reportDate: skinReport.reportedAt.toISOString(),
              skinType: skinReport.skinType,
              concerns: toStringArray(skinReport.concerns),
              summary: skinReport.summary,
            }, // 绝不含 photoUrl（红线 6）
      memories: memoryRows.map(toMemoryRow),
      tasks: taskRows.map((t) => ({
        id: t.id,
        taskType: t.taskType,
        taskTypeLabel: COPILOT_TASK_TYPE_META[t.taskType]?.label ?? t.taskType,
        title: scrubWechatPlaceholder(t.title),
        status: t.status,
        createdAt: t.createdAt.toISOString(),
      })),
      itemcode,
      contactLinked: contactIds.length > 0,
      externalUserId: contactFallback.externalUserId,
    };
  }

  /** 一物一码活动摘要：mono 只读签名通道；未配置/失败降级 null 不阻塞详情 */
  private async loadItemcodeActivity(
    staff: StaffIdentity,
    phone: string | null,
  ): Promise<StaffCustomerItemcodeRow[] | null> {
    if (!phone) return null;
    try {
      const page = await this.monoClient.queryCustomerActivity(staff.staffExtId, phone, {
        size: 20,
      });
      return page.rows.map((raw) => {
        const r = raw as Record<string, unknown>;
        return {
          kind: (typeof r.kind === 'string' ? r.kind : 'scan') as StaffCustomerItemcodeRow['kind'],
          soldAt: typeof r.soldAt === 'string' ? r.soldAt : null,
          productName: typeof r.productName === 'string' ? r.productName : null,
          dealerName: typeof r.dealerName === 'string' ? r.dealerName : null,
        };
      });
    } catch (err) {
      this.logger.warn(
        `[staff-customers] 一物一码活动查询降级: ${err instanceof Error ? err.message : err}`,
      );
      return null;
    }
  }

  // ============================================
  // 拨号：GET /customers/:id/phone（真实号码 + 审计行）
  // ============================================

  async dialPhone(staff: StaffIdentity, id: string): Promise<{ phone: string }> {
    await this.scope.assertDetailAccess(staff, id);
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { phone: true },
    });
    if (!user) throw new NotFoundException('顾客不存在');
    if (!user.phone) throw new BadRequestException('该顾客未授权手机号，无法拨号');

    // 审计行（summary 不落明文号码——红线 1）
    void this.audit
      .recordRun({
        staff,
        sceneKey: 'staff_customer_phone',
        status: 'SUCCESS',
        latencyMs: 0,
        resultSummary: `拨号取号 customer=${id}`,
        refType: 'user',
        refId: id,
      })
      .catch(() => undefined);
    return { phone: user.phone };
  }

  // ============================================
  // 记忆：手写直落 / AI 待确认 / 确认 / 删除
  // ============================================

  /** 手写记忆（拍板 4：直落库 ACTIVE）；TABOO（过敏/健康）带 cautionHint 由前端二次确认 */
  async createMemory(
    staff: StaffIdentity,
    userId: string,
    input: StaffCustomerMemoryCreateInput,
  ): Promise<{ memory: StaffCustomerMemoryRow; cautionHint: string | null }> {
    await this.scope.assertDetailAccess(staff, userId);
    const subject = input.subject?.trim() || MEMORY_SUBJECT_DEFAULTS[input.type];
    const row = await this.memories.upsertForUser({
      userId,
      type: input.type,
      subject,
      content: input.content.trim(),
      status: 'ACTIVE',
      sourceRef: staff.accountId,
    });
    return {
      memory: toMemoryRow(row),
      cautionHint: input.type === 'TABOO' ? STAFF_MEMORY_TABOO_HINT : null,
    };
  }

  /**
   * AI save_memory（工具链路）：落待确认（NEEDS_REVIEW）+ staff_agent_actions PENDING 行
   * （审计服务嵌套建行——runId 外键必有所属运行行，sceneKey=staff_memory_save 一行一动作），
   * 确认后才可注入。args 只含业务键，不含手机号等敏感字段。
   */
  async createAiMemory(
    staff: StaffIdentity,
    userId: string,
    input: StaffCustomerMemoryCreateInput,
  ): Promise<{ memoryId: string }> {
    await this.scope.assertDetailAccess(staff, userId);
    const subject = input.subject?.trim() || MEMORY_SUBJECT_DEFAULTS[input.type];
    const content = input.content.trim();
    const row = await this.memories.upsertForUser({
      userId,
      type: input.type,
      subject,
      content,
      status: 'NEEDS_REVIEW',
      sourceRef: staff.accountId,
    });
    await this.audit.recordRun({
      staff,
      sceneKey: 'staff_memory_save',
      status: 'SUCCESS',
      latencyMs: 0,
      resultSummary: `AI 写记忆待确认 customer=${userId}`,
      refType: 'user',
      refId: userId,
      actions: [
        {
          toolName: 'save_memory',
          status: 'PENDING',
          args: { userId, type: input.type, subject, content },
          result: JSON.stringify({ memoryId: row.id }),
        },
      ],
    });
    return { memoryId: row.id };
  }

  /** 确认（AI 待确认 → ACTIVE）：限定本会话本人名下（sourceRef=accountId），越权 404 */
  async confirmMemory(staff: StaffIdentity, id: string): Promise<{ ok: boolean }> {
    const memory = await this.ownMemory(staff, id);
    if (memory.status !== 'NEEDS_REVIEW') {
      throw new BadRequestException('该记忆不在待确认状态');
    }
    await this.memories.confirm(id);
    await this.closeLinkedAction(id, 'CONFIRMED');
    return { ok: true };
  }

  /** 删除（RETIRED 软墓碑）：限定本人手写/AI 待确认行；AI 行连带取消 PENDING 动作 */
  async deleteMemory(staff: StaffIdentity, id: string): Promise<{ ok: boolean }> {
    await this.ownMemory(staff, id);
    await this.memories.remove(id);
    await this.closeLinkedAction(id, 'CANCELLED');
    return { ok: true };
  }

  /** 本人名下 staffapp 记忆判定（确认/删除共用；他人员工/其他来源一律 404 不泄露存在性） */
  private async ownMemory(staff: StaffIdentity, id: string) {
    const memory = await this.prisma.contactMemory.findUnique({ where: { id } });
    if (!memory || memory.sourceType !== 'staffapp' || memory.sourceRef !== staff.accountId) {
      throw new NotFoundException('记忆不存在');
    }
    return memory;
  }

  /** 关联 staff_agent_actions 行收口（result 文本含 memoryId 的 PENDING save_memory） */
  private async closeLinkedAction(memoryId: string, status: 'CONFIRMED' | 'CANCELLED') {
    await this.prisma.staffAgentAction
      .updateMany({
        where: {
          toolName: 'save_memory',
          status: 'PENDING',
          result: { contains: memoryId },
        },
        data: { status, ...(status === 'CONFIRMED' ? { confirmedAt: new Date() } : {}) },
      })
      .catch(() => undefined);
  }

  // ============================================
  // 工具辅助（staff-customer.tools 专用：输出打码、无手机号入参）
  // ============================================

  /** search_customers 工具体：范围服务端解析，输出打码行 */
  async searchForTool(staff: StaffIdentity, keyword?: string) {
    const page = await this.list(staff, {
      search: keyword,
      page: 1,
      pageSize: 10,
    });
    return {
      total: page.total,
      rows: page.data.map((r) => ({
        id: r.id,
        nickname: r.nickname,
        phoneMasked: r.phoneMasked,
        levelName: r.levelName,
        boundStoreName: r.boundStoreName,
        lastOrderAt: r.lastOrderAt,
      })),
    };
  }

  /** get_customer 工具体：全貌摘要（打码；分区计数代替全量行，防上下文爆） */
  async getForTool(staff: StaffIdentity, userId: string) {
    const detail = await this.detail(staff, userId);
    return {
      profile: detail.profile,
      orderCount: detail.recentOrders.length,
      latestOrder: detail.recentOrders[0] ?? null,
      couponCount: detail.coupons.length,
      skinSummary: detail.skinSummary,
      memories: detail.memories.slice(0, 10).map((m) => ({
        type: m.type,
        subject: m.subject,
        content: m.content,
        status: m.status,
      })),
      pendingTaskCount: detail.tasks.filter((t) => t.status === 'PENDING').length,
      contactLinked: detail.contactLinked,
    };
  }

  /** query_customer_activity 工具体：服务端按 customerId 解析手机号走 mono，出口打码 */
  async activityForTool(staff: StaffIdentity, userId: string) {
    await this.scope.assertDetailAccess(staff, userId);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { phone: true },
    });
    if (!user) throw new NotFoundException('顾客不存在');
    if (!user.phone) {
      return { summary: '该顾客未授权手机号，查不到一物一码记录。', rows: [] };
    }
    const itemcode = await this.loadItemcodeActivity(staff, user.phone);
    if (!itemcode || itemcode.length === 0) {
      return { summary: '该顾客名下一物一码没有扫码/售出/业绩记录。', rows: [] };
    }
    return {
      summary: `一物一码活动共 ${itemcode.length} 条（近 20 条），最新：${itemcode[0]?.productName ?? '未知产品'}。`,
      rows: itemcode,
    };
  }
}

// ============================================
// 纯函数与映射（单测直构）
// ============================================

/**
 * 同 userId 多条 Contact 时取有效值（调用方按最近活跃倒序传入）：首个非空昵称/手机号/企微 externalUserId
 */
export function pickContactFallback(
  contacts: Array<{
    nickname?: string | null;
    phone?: string | null;
    externalUserId?: string | null;
  }>,
): { nickname: string | null; phone: string | null; externalUserId: string | null } {
  let nickname: string | null = null;
  let phone: string | null = null;
  let externalUserId: string | null = null;
  for (const c of contacts) {
    if (!nickname && sanitizeCustomerName(c.nickname)) nickname = sanitizeCustomerName(c.nickname)!;
    if (!phone && c.phone?.trim()) phone = c.phone.trim();
    if (!externalUserId && c.externalUserId?.trim()) externalUserId = c.externalUserId.trim();
    if (nickname && phone && externalUserId) break;
  }
  return { nickname, phone, externalUserId };
}

/**
 * 顾客展示身份回退：User 主档优先，空缺回退 Contact 企微资料。
 * nickname 保持 null 语义（前端兜底「未命名顾客」）；手机号只出打码形态（红线）。
 */
export function resolveCustomerIdentity(
  user: { nickname?: string | null; phone?: string | null },
  fallback?: { nickname?: string | null; phone?: string | null } | null,
): { nickname: string | null; phoneMasked: string | null } {
  const userNickname = sanitizeCustomerName(user.nickname) ?? null;
  const effectivePhone = user.phone?.trim() || fallback?.phone?.trim() || null;
  return {
    nickname: userNickname ?? sanitizeCustomerName(fallback?.nickname) ?? null,
    phoneMasked: maskPhone(effectivePhone),
  };
}

/** 搜索条件：纯数字按手机尾号（endsWith，覆盖「后 4 位」），其余按昵称模糊；User 与 Contact 两侧同查 */
export function buildSearchWhere(search?: string): Prisma.UserWhereInput {
  const s = search?.trim();
  if (!s) return {};
  if (/^\d+$/.test(s)) {
    return {
      OR: [{ phone: { endsWith: s } }, { contacts: { some: { phone: { endsWith: s } } } }],
    };
  }
  return {
    OR: [{ nickname: { contains: s } }, { contacts: { some: { nickname: { contains: s } } } }],
  };
}

/** 商品摘要：明细优先「A ×2、B ×1」，无明细回落订单商品名 */
export function buildItemSummary(
  items: Array<{ quantity: number; product: { name: string } }>,
  fallbackName: string | null,
): string {
  if (items.length > 0) {
    return items.map((i) => `${i.product.name} ×${i.quantity}`).join('、');
  }
  return fallbackName ?? '';
}

function toStringArray(v: Prisma.JsonValue): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

function toMemoryRow(m: {
  id: string;
  type: string;
  subject: string;
  content: string;
  sourceType: string;
  status: string;
  createdAt: Date;
}): StaffCustomerMemoryRow {
  return {
    id: m.id,
    type: m.type,
    subject: m.subject,
    content: m.content,
    sourceType: m.sourceType,
    status: STAFF_MEMORY_STATUS_LABELS[m.status] ?? m.status,
    createdAt: m.createdAt.toISOString(),
  };
}
