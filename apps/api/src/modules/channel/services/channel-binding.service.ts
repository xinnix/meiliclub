import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import { EventService } from '../../event/services/event.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { BusinessException, NotFoundBusinessException, ErrorCodes } from '../../../core/exceptions';

/** 换绑限额：12 个月内最多 2 次（方案 §3.1 / §十-8） */
export const REBIND_LIMIT = 2;
export const REBIND_WINDOW_MONTHS = 12;

export const CHANNEL_ERRORS = {
  BINDING_NOT_FOUND: 'CHANNEL_BINDING_NOT_FOUND',
  STORE_UNAVAILABLE: 'CHANNEL_STORE_UNAVAILABLE',
  REBIND_LIMIT: 'CHANNEL_REBIND_LIMIT',
  BINDING_CONFLICT: 'CHANNEL_BINDING_CONFLICT',
} as const;

interface ActiveBindingRow {
  id: string;
  storeId: string | null;
  storeStaffId: string | null;
  staffWecomAddedAt?: Date | null;
}

export interface InheritFromReferrerResult {
  inherited: boolean;
  bindingId?: string;
  storeId?: string | null;
  storeStaffId?: string | null;
  reason?:
    | 'SELF_OR_EMPTY'
    | 'REFERRER_NO_BINDING'
    | 'REFERRER_UNUSABLE'
    | 'ALREADY_BOUND'
    | 'CONFLICT';
}

/**
 * 渠道绑定状态机（A-P3 渠道地基，方案 §3.1）：
 * - 同一顾客仅一条 ACTIVE：数据库 partial unique index `channel_bindings_active_user_uq` 兜底，
 *   服务层并发冲突捕获 P2002 → 重查收敛。
 * - 门店槽位：换绑写新行、旧行 REPLACED（12 个月内最多 2 次）；门店停用 → ENDED，不占换绑次数。
 * - 美容师槽位：只由企微活码加好友写入（加谁绑谁，后加覆盖前者；旧值由事件流留审计），
 *   有 ACTIVE 时门店槽位由领券选店/扫码绑店写入；加好友遇美容师-only 行（storeId 空）
 *   且该美容师有所属门店时回填门店槽位（G1，不覆盖已有门店）。
 *   跨店加好友（方案 C）：新美容师所属可用门店与原 ACTIVE 门店均非空且不同 → 门店槽位随美容师
 *   一起切换（旧行 REPLACED + 新行 ACTIVE，计 1 次换绑，新行挂待提示）；换绑次数用完则整条不动仅审计。
 */
@Injectable()
export class ChannelBindingService {
  private readonly logger = new Logger(ChannelBindingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventService: EventService,
  ) {}

  /** 我的绑定（小程序）：门店 + 美容师 + 换绑剩余次数；门店已停用时惰性置 ENDED */
  async getMine(userId: string) {
    let binding: any = await this.prisma.channelBinding.findFirst({
      where: { userId, status: 'ACTIVE' },
      include: {
        store: {
          select: {
            id: true,
            name: true,
            address: true,
            phone: true,
            latitude: true,
            longitude: true,
            status: true,
            deletedAt: true,
            liveCode: { select: { id: true, name: true, qrUrl: true, status: true } },
          },
        },
        storeStaff: {
          select: {
            id: true,
            name: true,
            phone: true,
            employeeId: true,
            storeId: true,
            // 配对 Employee 的展示字段（首页/门店页头像与职务）；未配对为 null
            employee: {
              select: { id: true, avatar: true, title: true, wecomUserid: true, isActive: true },
            },
          },
        },
      },
    });

    if (binding?.store && !this.isStoreUsable(binding.store)) {
      await this.prisma.channelBinding.updateMany({
        where: { id: binding.id, status: 'ACTIVE' },
        data: { status: 'ENDED' },
      });
      this.logger.log(`门店停用，绑定结束: user=${userId} binding=${binding.id}`);
      binding = null;
    }

    const remainingRebinds = await this.remainingRebinds(userId);
    const switchNotice =
      binding?.switchNoticePendingAt && binding.store && binding.storeStaff
        ? {
            bindingId: binding.id,
            storeId: binding.store.id,
            storeName: binding.store.name,
            storeStaffId: binding.storeStaff.id,
            staffName: binding.storeStaff.name,
            consumedRebinds: 1,
            remainingRebinds,
            switchedAt: binding.switchNoticePendingAt,
          }
        : null;

    return {
      binding: binding ? this.toView(binding) : null,
      remainingRebinds,
      switchNotice,
    };
  }

  /** 小程序已读/关闭跨店切换提示：清空当前 ACTIVE 行的待提示状态（只提示一次） */
  async ackSwitchNotice(userId: string) {
    const result = await this.prisma.channelBinding.updateMany({
      where: { userId, status: 'ACTIVE', switchNoticePendingAt: { not: null } },
      data: { switchNoticePendingAt: null },
    });
    return { acknowledged: result.count > 0 };
  }

  /**
   * 换绑门店：旧 ACTIVE → REPLACED（replacedById 指向新行），新 ACTIVE 继承已绑美容师
   * （换店不清除美容师）；12 个月内超过 2 次拒绝。当前门店已停用 → 旧行 ENDED，不占换绑次数。
   * source 默认 STORE_CLAIM（顾客自助）；admin 代客换绑传 ADMIN（来源审计可区分）。
   */
  async rebind(userId: string, storeId: string, source: 'STORE_CLAIM' | 'ADMIN' = 'STORE_CLAIM') {
    const current: any = await this.prisma.channelBinding.findFirst({
      where: { userId, status: 'ACTIVE' },
      select: {
        id: true,
        storeId: true,
        storeStaffId: true,
        staffWecomAddedAt: true,
        store: { select: { id: true, status: true, deletedAt: true } },
        storeStaff: { select: { storeId: true } },
      },
    });
    if (!current) {
      throw new BusinessException({
        message: '尚未绑定门店，无法换绑',
        errorCode: CHANNEL_ERRORS.BINDING_NOT_FOUND,
      });
    }

    const targetStore = await this.prisma.store.findUnique({
      where: { id: storeId },
      select: {
        id: true,
        status: true,
        deletedAt: true,
        dealer: { select: { externalId: true } },
      },
    });
    if (!targetStore || !this.isStoreUsable(targetStore)) {
      throw new BusinessException({
        message: '门店不存在或已停用',
        errorCode: CHANNEL_ERRORS.STORE_UNAVAILABLE,
      });
    }

    // 同店 = 幂等，不消耗换绑次数
    if (current.storeId === targetStore.id) {
      return this.getMine(userId);
    }

    const currentStoreUsable = !!current.store && this.isStoreUsable(current.store);
    if (currentStoreUsable && (await this.remainingRebinds(userId)) <= 0) {
      throw new BusinessException({
        message: `12 个月内最多换绑 ${REBIND_LIMIT} 次，如需再次更换请联系客服`,
        errorCode: CHANNEL_ERRORS.REBIND_LIMIT,
      });
    }

    // 防人店错配：换店后美容师仍须属于目标门店（含 storeId 为空视为不属于），否则清空美容师槽位
    const keepStaff =
      current.storeStaffId != null && current.storeStaff?.storeId === targetStore.id;
    const nextStoreStaffId = keepStaff ? current.storeStaffId : null;
    const nextStaffWecomAddedAt = keepStaff ? (current.staffWecomAddedAt ?? null) : null;

    let created: { id: string };
    try {
      created = await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // 门店停用导致的重新选店不算「换绑」：旧行 ENDED，新行直接生效
        const oldStatus = currentStoreUsable ? 'REPLACED' : 'ENDED';
        const retired = await tx.channelBinding.updateMany({
          where: { id: current.id, status: 'ACTIVE' },
          data: { status: oldStatus },
        });
        if (retired.count === 0) {
          throw new BusinessException({
            message: '绑定状态已变化，请刷新后重试',
            errorCode: CHANNEL_ERRORS.BINDING_CONFLICT,
          });
        }

        const binding = await tx.channelBinding.create({
          data: {
            userId,
            storeId: targetStore.id,
            // 同店美容师保留（人的关系由企微好友承载）；跨店美容师清空，避免人店错配
            storeStaffId: nextStoreStaffId,
            staffWecomAddedAt: nextStaffWecomAddedAt,
            dealerExternalId: targetStore.dealer?.externalId ?? null,
            source,
            status: 'ACTIVE',
          },
        });

        if (oldStatus === 'REPLACED') {
          await tx.channelBinding.update({
            where: { id: current.id },
            data: { replacedById: binding.id },
          });
        }
        return binding;
      });
    } catch (err) {
      if (err instanceof BusinessException) throw err;
      // 并发换绑/加好友抢先写入 ACTIVE：partial unique index 冲突
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new BusinessException({
          message: '绑定状态已变化，请刷新后重试',
          errorCode: CHANNEL_ERRORS.BINDING_CONFLICT,
        });
      }
      throw err;
    }

    await this.eventService.emit({
      type: 'channel.store_bound',
      userId,
      payload: {
        bindingId: created.id,
        storeId: targetStore.id,
        storeStaffId: nextStoreStaffId ?? undefined,
        source,
        previousBindingId: current.id,
      },
    });

    return this.getMine(userId);
  }

  /** 管理端：按顾客搜索绑定（默认 ACTIVE；可按状态/来源筛选） */
  async listForAdmin(query: {
    page?: number;
    pageSize?: number;
    search?: string;
    status?: 'ACTIVE' | 'REPLACED' | 'ENDED';
    source?:
      | 'STORE_CLAIM'
      | 'WECOM_ADD'
      | 'MIGRATION'
      | 'ADMIN'
      | 'ITEMCODE_SCAN'
      | 'REFERRAL_SHARE';
  }) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const where: Prisma.ChannelBindingWhereInput = { status: query.status ?? 'ACTIVE' };
    if (query.source) where.source = query.source;
    if (query.search) {
      where.user = {
        OR: [
          { username: { contains: query.search, mode: 'insensitive' } },
          { nickname: { contains: query.search, mode: 'insensitive' } },
          { phone: { contains: query.search } },
        ],
      };
    }

    const [items, total] = await Promise.all([
      this.prisma.channelBinding.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          user: {
            select: { id: true, username: true, nickname: true, phone: true, avatar: true },
          },
          store: { select: { id: true, name: true, status: true } },
          storeStaff: { select: { id: true, name: true, storeId: true } },
        },
      }),
      this.prisma.channelBinding.count({ where }),
    ]);

    const contactByUser = await this.loadContactProfiles([
      ...new Set(items.map((item) => item.userId)),
    ]);
    return {
      items: items.map((item) => {
        const contact = contactByUser.get(item.userId);
        const staffVisible = this.isStoreStaffInBindingStore(item);
        return {
          ...item,
          storeStaffId: staffVisible ? item.storeStaffId : null,
          storeStaff: staffVisible ? item.storeStaff : null,
          staffWecomAdded: Boolean(staffVisible && item.storeStaffId && item.staffWecomAddedAt),
          contactNickname: contact?.nickname ?? null,
          contactPhone: contact?.phone ?? null,
        };
      }),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  /** 按 userId 批量取 Contact 企微资料回退（同 userId 多条：按最近活跃倒序取首个非空昵称/手机号） */
  private async loadContactProfiles(
    userIds: string[],
  ): Promise<Map<string, { nickname: string | null; phone: string | null }>> {
    const out = new Map<string, { nickname: string | null; phone: string | null }>();
    if (!userIds.length) return out;
    const contacts = await this.prisma.contact.findMany({
      where: { userId: { in: userIds } },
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

  /**
   * 管理端：按美容师（StoreStaff）汇总下挂已加企微用户（只读）。
   * 口径 = ACTIVE 绑定且 storeStaffId 非空（企微活码加好友写入）；未配对 Employee 的
   * StoreStaff 同样出现（标注 wecomPaired=false）。
   */
  async listAdvisorsWithCustomers(query: { page?: number; pageSize?: number; search?: string }) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const search = query.search?.trim();

    const staffWhere: Prisma.StoreStaffWhereInput = { isActive: true };
    if (search) {
      staffWhere.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { phone: { contains: search } },
        { employee: { name: { contains: search, mode: 'insensitive' } } },
        { employee: { wecomUserid: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const staff = await this.prisma.storeStaff.findMany({
      where: staffWhere,
      select: {
        id: true,
        name: true,
        phone: true,
        employeeId: true,
        store: { select: { id: true, name: true } },
        employee: { select: { id: true, name: true, wecomUserid: true } },
      },
      orderBy: { name: 'asc' },
    });

    const staffIds = staff.map((s) => s.id);
    const bindings = staffIds.length
      ? await this.prisma.channelBinding.findMany({
          where: { status: 'ACTIVE', storeStaffId: { in: staffIds } },
          select: { storeStaffId: true, storeId: true, staffWecomAddedAt: true, createdAt: true },
        })
      : [];

    const agg = new Map<
      string,
      {
        count: number;
        wecomAddedCount: number;
        storeIds: Set<string>;
        lastAddedAt: Date | null;
      }
    >();
    for (const binding of bindings) {
      if (!binding.storeStaffId) continue;
      const entry = agg.get(binding.storeStaffId) ?? {
        count: 0,
        wecomAddedCount: 0,
        storeIds: new Set<string>(),
        lastAddedAt: null,
      };
      entry.count += 1;
      if (binding.staffWecomAddedAt) entry.wecomAddedCount += 1;
      if (binding.storeId) entry.storeIds.add(binding.storeId);
      if (!entry.lastAddedAt || binding.createdAt > entry.lastAddedAt) {
        entry.lastAddedAt = binding.createdAt;
      }
      agg.set(binding.storeStaffId, entry);
    }

    const rows = staff.map((s) => {
      const entry = agg.get(s.id);
      return {
        storeStaffId: s.id,
        staffName: s.name,
        staffPhone: s.phone,
        store: s.store ? { id: s.store.id, name: s.store.name } : null,
        storeName: s.store?.name ?? null,
        employee: s.employee
          ? { id: s.employee.id, name: s.employee.name, wecomUserid: s.employee.wecomUserid }
          : null,
        wecomPaired: Boolean(s.employee),
        customerCount: entry?.count ?? 0,
        wecomAddedCount: entry?.wecomAddedCount ?? 0,
        storeCount: entry?.storeIds.size ?? 0,
        lastAddedAt: entry?.lastAddedAt ?? null,
      };
    });

    rows.sort(
      (a, b) =>
        b.customerCount - a.customerCount || a.staffName.localeCompare(b.staffName, 'zh-CN'),
    );
    const total = rows.length;
    const items = rows.slice((page - 1) * pageSize, page * pageSize);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  /**
   * 管理端：单个美容师下挂用户分页名单（只读）。
   * 支持按 storeStaffId 直查，或按配对 Employee id 反查其配对 StoreStaff（取最近更新的一行，
   * 与 applyWecomAdd 口径一致）。并列展示归属销售 Contact.ownerEmployeeId，不一致由前端提示。
   */
  async advisorCustomers(query: {
    storeStaffId?: string;
    employeeId?: string;
    page?: number;
    pageSize?: number;
    search?: string;
  }) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;

    let storeStaffId = query.storeStaffId;
    if (!storeStaffId && query.employeeId) {
      const paired = await this.prisma.storeStaff.findFirst({
        where: { employeeId: query.employeeId, isActive: true },
        orderBy: { updatedAt: 'desc' },
        select: { id: true },
      });
      storeStaffId = paired?.id;
    }
    if (!storeStaffId) {
      return { staff: null, items: [], total: 0, page, pageSize, totalPages: 0 };
    }

    const staff = await this.prisma.storeStaff.findUnique({
      where: { id: storeStaffId },
      select: {
        id: true,
        name: true,
        phone: true,
        employeeId: true,
        store: { select: { id: true, name: true } },
        employee: { select: { id: true, name: true, wecomUserid: true } },
      },
    });
    if (!staff) {
      throw new NotFoundBusinessException('StoreStaff', storeStaffId, ErrorCodes.NOT_FOUND);
    }

    const where: Prisma.ChannelBindingWhereInput = {
      status: 'ACTIVE',
      storeStaffId: staff.id,
    };
    const search = query.search?.trim();
    if (search) {
      where.user = {
        OR: [
          { username: { contains: search, mode: 'insensitive' } },
          { nickname: { contains: search, mode: 'insensitive' } },
          { phone: { contains: search } },
        ],
      };
    }

    const [items, total] = await Promise.all([
      this.prisma.channelBinding.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          user: {
            select: { id: true, username: true, nickname: true, phone: true, avatar: true },
          },
          store: { select: { id: true, name: true } },
        },
      }),
      this.prisma.channelBinding.count({ where }),
    ]);

    // 归属销售 / 最近活跃 / 企微资料回退在 Contact 侧：按 userId 批量查，每用户取最近活跃一条
    const userIds = [...new Set(items.map((item) => item.userId))];
    const contacts = userIds.length
      ? await this.prisma.contact.findMany({
          where: { userId: { in: userIds } },
          select: {
            userId: true,
            ownerEmployeeId: true,
            lastActiveAt: true,
            nickname: true,
            phone: true,
            owner: { select: { id: true, name: true } },
          },
          orderBy: { lastActiveAt: 'desc' },
        })
      : [];
    const contactByUser = new Map<string, (typeof contacts)[number]>();
    const contactProfileByUser = new Map<
      string,
      { nickname: string | null; phone: string | null }
    >();
    for (const contact of contacts) {
      if (!contact.userId) continue;
      if (!contactByUser.has(contact.userId)) {
        contactByUser.set(contact.userId, contact);
      }
      const profile = contactProfileByUser.get(contact.userId) ?? { nickname: null, phone: null };
      if (!profile.nickname && contact.nickname?.trim()) profile.nickname = contact.nickname.trim();
      if (!profile.phone && contact.phone?.trim()) profile.phone = contact.phone.trim();
      contactProfileByUser.set(contact.userId, profile);
    }

    const staffEmployeeId = staff.employeeId;
    return {
      staff: {
        storeStaffId: staff.id,
        staffName: staff.name,
        staffPhone: staff.phone,
        store: staff.store ? { id: staff.store.id, name: staff.store.name } : null,
        storeName: staff.store?.name ?? null,
        employee: staff.employee
          ? {
              id: staff.employee.id,
              name: staff.employee.name,
              wecomUserid: staff.employee.wecomUserid,
            }
          : null,
        wecomPaired: Boolean(staff.employee),
      },
      items: items.map((item) => {
        const contact = contactByUser.get(item.userId);
        const contactProfile = contactProfileByUser.get(item.userId);
        const ownerEmployeeId = contact?.ownerEmployeeId ?? null;
        return {
          bindingId: item.id,
          userId: item.userId,
          nickname: item.user?.nickname ?? null,
          username: item.user?.username ?? null,
          phone: item.user?.phone ?? null,
          contactNickname: contactProfile?.nickname ?? null,
          contactPhone: contactProfile?.phone ?? null,
          avatar: item.user?.avatar ?? null,
          boundAt: item.createdAt,
          store: item.store ? { id: item.store.id, name: item.store.name } : null,
          source: item.source,
          staffWecomAdded: Boolean(item.staffWecomAddedAt),
          staffWecomAddedAt: item.staffWecomAddedAt ?? null,
          staffEmployee: staff.employee
            ? {
                id: staff.employee.id,
                name: staff.employee.name,
                wecomUserid: staff.employee.wecomUserid,
              }
            : null,
          wecomPaired: Boolean(staff.employee),
          ownerEmployeeId,
          ownerName: contact?.owner?.name ?? null,
          ownerConsistent: ownerEmployeeId != null && ownerEmployeeId === staffEmployeeId,
          ownerMismatch: ownerEmployeeId != null && ownerEmployeeId !== staffEmployeeId,
          lastActiveAt: contact?.lastActiveAt ?? null,
        };
      }),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  /**
   * 管理端：某顾客的绑定历史链。replacedById 无 Prisma 自关联（迁移手写的审计指针），
   * 这里批量补查下一条记录，避免 N+1。
   */
  async historyForAdmin(userId: string) {
    const items = await this.prisma.channelBinding.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: {
        store: { select: { id: true, name: true, status: true } },
        storeStaff: { select: { id: true, name: true, storeId: true } },
      },
    });

    const nextIds = [
      ...new Set(items.map((item) => item.replacedById).filter(Boolean) as string[]),
    ];
    const nextRows = nextIds.length
      ? await this.prisma.channelBinding.findMany({
          where: { id: { in: nextIds } },
          select: {
            id: true,
            status: true,
            storeId: true,
            createdAt: true,
            store: { select: { name: true } },
          },
        })
      : [];
    const nextById = new Map(nextRows.map((row) => [row.id, row]));

    return items.map((item) => {
      const staffVisible = this.isStoreStaffInBindingStore(item);
      return {
        ...item,
        storeStaffId: staffVisible ? item.storeStaffId : null,
        storeStaff: staffVisible ? item.storeStaff : null,
        staffWecomAdded: Boolean(staffVisible && item.storeStaffId && item.staffWecomAddedAt),
        replacedBy: item.replacedById ? (nextById.get(item.replacedById) ?? null) : null,
      };
    });
  }

  /**
   * 活码加好友挂接（wecom/external-contact.service 调用）：
   * 接待成员 → Employee → 配对 StoreStaff → 顾客 ACTIVE 绑定写美容师槽位。
   * 无 ACTIVE：新建（门店=该美容师所属门店）；有 ACTIVE：只补/覆盖美容师，
   * 门店槽位仅在美容师-only 行且该美容师有所属可用门店时回填（G1）。
   * 顾客尚未 OneID 归并到 User 时跳过（用户可见日志，不静默写错人）。
   */
  async applyWecomAdd(input: {
    externalUserId: string;
    ownerWecomUserid?: string | null;
  }): Promise<void> {
    const { externalUserId, ownerWecomUserid } = input;
    if (!ownerWecomUserid) return;

    const employee = await this.prisma.employee.findUnique({
      where: { wecomUserid: ownerWecomUserid },
      select: { id: true, isActive: true },
    });
    if (!employee || !employee.isActive) {
      this.logger.warn(
        `美容师绑定跳过: 员工 ${ownerWecomUserid} 未建档或已停用, externalUserId=${externalUserId}`,
      );
      return;
    }

    const staff: any = await this.prisma.storeStaff.findFirst({
      where: { employeeId: employee.id, isActive: true },
      select: {
        id: true,
        name: true,
        storeId: true,
        store: {
          select: {
            id: true,
            status: true,
            deletedAt: true,
            dealer: { select: { externalId: true } },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });
    if (!staff) {
      this.logger.warn(
        `美容师绑定跳过: 员工 ${ownerWecomUserid} 未配对美容师（手机号同步/后台指认前先不绑）`,
      );
      return;
    }

    const contact = await this.prisma.contact.findFirst({
      where: { OR: [{ externalUserId }, { openId: externalUserId }] },
      select: { id: true, userId: true },
    });
    if (!contact?.userId) {
      this.logger.warn(
        `美容师绑定跳过: externalUserId=${externalUserId} 尚未 OneID 归并到商城用户（等用户登录/手机号授权后归并）`,
      );
      return;
    }

    const storeUsable = !!staff.store && this.isStoreUsable(staff.store);
    const staffStoreId = (staff.store?.id ?? staff.storeId ?? null) as string | null;
    const staffRef = {
      id: staff.id as string,
      // 加好友发生在选店前时允许只有人；门店停用/未同步则不落门店
      storeId: storeUsable ? (staff.store.id as string) : null,
      dealerExternalId: storeUsable ? (staff.store.dealer?.externalId ?? null) : null,
    };

    const active: ActiveBindingRow | null = await this.prisma.channelBinding.findFirst({
      where: { userId: contact.userId, status: 'ACTIVE' },
      select: { id: true, storeId: true, storeStaffId: true, staffWecomAddedAt: true },
    });

    // 方案 C：新美容师所属可用门店与原 ACTIVE 门店都非空且不同 → 门店槽位随美容师一起切换
    // （旧行 REPLACED、新行 ACTIVE、计 1 次换绑；配额用完则整条绑定保持不动，仅审计）。
    if (active && staffRef.storeId && active.storeId && active.storeId !== staffRef.storeId) {
      // 同一美容师重复回调（已确认加企微）：幂等早退，不重复切、不重复计次
      if (active.storeStaffId === staffRef.id && active.staffWecomAddedAt != null) return;
      await this.switchStoreOnWecomAdd({
        userId: contact.userId,
        contactId: contact.id,
        externalUserId,
        active,
        staffRef,
        employeeId: employee.id,
      });
      return;
    }

    if (!active) {
      try {
        const created = await this.prisma.channelBinding.create({
          data: {
            userId: contact.userId,
            storeId: staffRef.storeId,
            storeStaffId: staffRef.id,
            staffWecomAddedAt: new Date(),
            dealerExternalId: staffRef.dealerExternalId,
            source: 'WECOM_ADD',
            status: 'ACTIVE',
          },
        });
        await this.emitBeauticianBound({
          userId: contact.userId,
          contactId: contact.id,
          externalUserId,
          bindingId: created.id,
          storeId: created.storeId,
          storeStaffId: staffRef.id,
          employeeId: employee.id,
          backfilledStore: false,
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          // 并发：另一条 ACTIVE 已写入（如同时领券选店）→ 重查走补/覆盖，不重复建行
          const raced: ActiveBindingRow | null = await this.prisma.channelBinding.findFirst({
            where: { userId: contact.userId, status: 'ACTIVE' },
            select: { id: true, storeId: true, storeStaffId: true, staffWecomAddedAt: true },
          });
          if (raced) {
            // G1：重查到的行同样可能缺门店槽位（并发对手方是美容师-only 绑定）
            const backfilledStore = await this.backfillStoreIfEmpty(raced, staffRef);
            await this.overwriteBeautician(raced, {
              userId: contact.userId,
              contactId: contact.id,
              externalUserId,
              storeStaffId: staffRef.id,
              staffStoreId,
              employeeId: employee.id,
              backfilledStore,
            });
            return;
          }
        }
        throw err;
      }
      return;
    }

    // G1：已有 ACTIVE 但门店槽位为空（美容师-only 行）→ 回填美容师所属门店。
    // 独立于美容师槽位是否变化：同美容师幂等早退（overwriteBeautician 内）不得挡住门店回填，
    // 所以先回填、再覆盖美容师；事件里的 storeId 用回填后的最终值。
    const backfilledStore = await this.backfillStoreIfEmpty(active, staffRef);

    await this.overwriteBeautician(active, {
      userId: contact.userId,
      contactId: contact.id,
      externalUserId,
      storeStaffId: staffRef.id,
      staffStoreId,
      employeeId: employee.id,
      backfilledStore,
    });
  }

  /**
   * 好友商品分享下单归属继承（OrderService.createMiniappOrder 事务内、快照冻结之前调用）：
   * - 仅空写不覆盖：B 已有不同门店或已有美容师时绝不覆盖，且绝不跨店继承美容师；
   * - 继承的美容师 staffWecomAddedAt 恒置 null（与企微加好友解耦，不发 channel.beautician_bound）；
   * - 门店槽位新写入时发 channel.store_bound（source=REFERRAL_SHARE）；
   * - 并发撞 channel_bindings_active_user_uq 安全收敛，绝不阻塞建单。
   */
  async inheritFromReferrer(
    tx: Prisma.TransactionClient,
    input: { userId: string; referrerId: string },
  ): Promise<InheritFromReferrerResult> {
    if (!input.referrerId || input.referrerId === input.userId) {
      return { inherited: false, reason: 'SELF_OR_EMPTY' };
    }

    const referrerBinding = await tx.channelBinding.findFirst({
      where: { userId: input.referrerId, status: 'ACTIVE' },
      select: {
        id: true,
        storeId: true,
        storeStaffId: true,
        dealerExternalId: true,
        store: {
          select: {
            id: true,
            status: true,
            deletedAt: true,
            dealer: { select: { externalId: true } },
          },
        },
        storeStaff: {
          select: {
            id: true,
            isActive: true,
            storeId: true,
          },
        },
      },
    });
    if (!referrerBinding) {
      return { inherited: false, reason: 'REFERRER_NO_BINDING' };
    }

    const validStore =
      referrerBinding.store && this.isStoreUsable(referrerBinding.store)
        ? referrerBinding.store
        : null;
    const validStoreId = validStore?.id ?? null;
    const validDealerExternalId = validStore
      ? (validStore.dealer?.externalId ?? referrerBinding.dealerExternalId ?? null)
      : null;

    let validStaffId: string | null =
      referrerBinding.storeStaff && referrerBinding.storeStaff.isActive
        ? referrerBinding.storeStaff.id
        : null;
    // 防人店错配：有有效门店时美容师必须同店；原绑定门店已停用时不再单独继承美容师
    if (validStaffId) {
      const staffStoreId = referrerBinding.storeStaff?.storeId ?? null;
      if (validStoreId) {
        if (staffStoreId !== validStoreId) validStaffId = null;
      } else if (referrerBinding.storeId) {
        validStaffId = null;
      }
    }

    if (!validStoreId && !validStaffId) {
      return { inherited: false, reason: 'REFERRER_UNUSABLE' };
    }

    const active = await tx.channelBinding.findFirst({
      where: { userId: input.userId, status: 'ACTIVE' },
      select: { id: true, storeId: true, storeStaffId: true },
    });

    // 情况 A：B 无 ACTIVE 记录 → 新建 REFERRAL_SHARE 绑定，staffWecomAddedAt 留 null
    if (!active) {
      try {
        const created = await tx.channelBinding.create({
          data: {
            userId: input.userId,
            storeId: validStoreId,
            storeStaffId: validStaffId,
            staffWecomAddedAt: null,
            dealerExternalId: validDealerExternalId,
            source: 'REFERRAL_SHARE',
            status: 'ACTIVE',
          },
          select: { id: true, storeId: true, storeStaffId: true },
        });
        if (created.storeId) {
          await this.emitStoreBound(input.userId, created.id, created.storeId, 'REFERRAL_SHARE');
        }
        return {
          inherited: true,
          bindingId: created.id,
          storeId: created.storeId,
          storeStaffId: created.storeStaffId,
        };
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          this.logger.warn(
            `分享继承并发冲突（忽略，不阻断建单）: user=${input.userId} referrer=${input.referrerId}`,
          );
          return { inherited: false, reason: 'CONFLICT' };
        }
        throw err;
      }
    }

    // 情况 B：B 有 ACTIVE 但门店和美容师都为空 → 补填（staffWecomAddedAt 保持 null）
    if (active.storeId == null && active.storeStaffId == null) {
      const updated = await tx.channelBinding.updateMany({
        where: { id: active.id, status: 'ACTIVE', storeId: null, storeStaffId: null },
        data: {
          storeId: validStoreId,
          dealerExternalId: validDealerExternalId,
          storeStaffId: validStaffId,
          staffWecomAddedAt: null,
        },
      });
      if (updated.count === 0) {
        return { inherited: false, reason: 'CONFLICT' };
      }
      if (validStoreId) {
        await this.emitStoreBound(input.userId, active.id, validStoreId, 'REFERRAL_SHARE');
      }
      return {
        inherited: true,
        bindingId: active.id,
        storeId: validStoreId,
        storeStaffId: validStaffId,
      };
    }

    // 情况 C：B 已有同店且美容师为空 → 仅补填美容师（不覆盖原 source/storeId，staffWecomAddedAt 保持 null）
    if (
      active.storeId != null &&
      validStoreId != null &&
      active.storeId === validStoreId &&
      active.storeStaffId == null &&
      validStaffId != null
    ) {
      const updated = await tx.channelBinding.updateMany({
        where: {
          id: active.id,
          status: 'ACTIVE',
          storeId: validStoreId,
          storeStaffId: null,
        },
        data: { storeStaffId: validStaffId },
      });
      if (updated.count === 0) {
        return { inherited: false, reason: 'CONFLICT' };
      }
      return {
        inherited: true,
        bindingId: active.id,
        storeId: active.storeId,
        storeStaffId: validStaffId,
      };
    }

    // 情况 D：B 已有不同门店，或已有美容师 → 严格不覆盖、不跨店继承
    return { inherited: false, reason: 'ALREADY_BOUND' };
  }

  /** 门店停用 → 该门店的 ACTIVE 绑定全部结束（供 C2/C4 状态变更时调用；本批仅提供能力） */
  async endActiveForStore(storeId: string): Promise<number> {
    const result = await this.prisma.channelBinding.updateMany({
      where: { storeId, status: 'ACTIVE' },
      data: { status: 'ENDED' },
    });
    if (result.count > 0) {
      this.logger.log(`门店停用，结束绑定 ${result.count} 条: store=${storeId}`);
    }
    return result.count;
  }

  /**
   * 领券选店的门店槽位（C2 领取事务内调用）：
   * - 无 ACTIVE 绑定：建行（门店 + 来源 STORE_CLAIM）；
   * - 有 ACTIVE 但只有美容师（storeId 为空）：补门店槽位；
   * - 已有 ACTIVE 门店：不覆盖（尊重顾客主动选择，方案 §3.1）。
   * source 默认 STORE_CLAIM（顾客自助选店）；扫码绑店传 ITEMCODE_SCAN（G4）。
   * created||filled 时补发 channel.store_bound（两来源都发，dedupeKey=bindingId 幂等；
   * 换绑 rebind 路径自带事件，不经此方法）。并发写入的 partial unique 冲突由调用方
   * 事务回滚后重试收敛。
   */
  async ensureStoreSlot(
    tx: Prisma.TransactionClient,
    input: {
      userId: string;
      storeId: string;
      dealerExternalId?: number | null;
      source?: 'STORE_CLAIM' | 'ITEMCODE_SCAN';
    },
  ): Promise<{ bindingId: string; storeId: string; created: boolean; filled: boolean }> {
    const source = input.source ?? 'STORE_CLAIM';
    const active = await tx.channelBinding.findFirst({
      where: { userId: input.userId, status: 'ACTIVE' },
      select: { id: true, storeId: true },
    });

    if (!active) {
      const created = await tx.channelBinding.create({
        data: {
          userId: input.userId,
          storeId: input.storeId,
          dealerExternalId: input.dealerExternalId ?? null,
          source,
          status: 'ACTIVE',
        },
        select: { id: true, storeId: true },
      });
      await this.emitStoreBound(input.userId, created.id, created.storeId ?? input.storeId, source);
      return {
        bindingId: created.id,
        storeId: created.storeId ?? input.storeId,
        created: true,
        filled: true,
      };
    }

    if (active.storeId) {
      return { bindingId: active.id, storeId: active.storeId, created: false, filled: false };
    }

    await tx.channelBinding.updateMany({
      where: { id: active.id, status: 'ACTIVE', storeId: null },
      data: { storeId: input.storeId, dealerExternalId: input.dealerExternalId ?? null },
    });
    await this.emitStoreBound(input.userId, active.id, input.storeId, source);
    return { bindingId: active.id, storeId: input.storeId, created: false, filled: true };
  }

  /** 门店槽位写入事件（G5：领券选店/扫码绑店路径补发；dedupeKey=bindingId 幂等） */
  private async emitStoreBound(
    userId: string,
    bindingId: string,
    storeId: string,
    source: string,
  ): Promise<void> {
    await this.eventService.emit({
      type: 'channel.store_bound',
      userId,
      dedupeKey: `store-bound:${bindingId}`,
      payload: { bindingId, storeId, source },
    });
  }

  /**
   * G1：ACTIVE 行门店槽位为空时回填美容师所属门店（含经销商快照）。
   * guard id+ACTIVE+storeId:null 并发安全；回填成功就地改写入参 active（调用方
   * 后续事件取最终 storeId）。门店不可用（staffRef.storeId=null）或已有门店时不动。
   */
  private async backfillStoreIfEmpty(
    active: ActiveBindingRow,
    storeRef: { storeId: string | null; dealerExternalId: number | null },
  ): Promise<boolean> {
    if (!storeRef.storeId || active.storeId) return false;
    const filled = await this.prisma.channelBinding.updateMany({
      where: { id: active.id, status: 'ACTIVE', storeId: null },
      data: { storeId: storeRef.storeId, dealerExternalId: storeRef.dealerExternalId },
    });
    if (filled.count > 0) {
      active.storeId = storeRef.storeId;
      this.logger.log(`加好友回填门店槽位: binding=${active.id} store=${storeRef.storeId}`);
      return true;
    }
    return false;
  }

  /**
   * 方案 C：跨店加好友时门店槽位随美容师一起切换（计 1 次换绑）。
   * - 有剩余换绑次数：单事务旧行 REPLACED（replacedById 指向新行）+ 建新 ACTIVE 行
   *   （新店 + 新美容师 + dealerExternalId 快照 + switchNoticePendingAt 待提示）；新行产生后
   *   旧行 REPLACED 自动被 remainingRebinds 计为 1 次。
   * - 次数用完：绑定保持原门店 + 原美容师不动，仅 warn + 发 channel.beautician_switch_skipped 审计事件。
   * - 并发：沿用 rebind 的 P2002/状态冲突处理；若重查发现已切到同一目标门店+美容师则幂等收敛。
   */
  private async switchStoreOnWecomAdd(input: {
    userId: string;
    contactId: string;
    externalUserId: string;
    active: ActiveBindingRow;
    staffRef: { id: string; storeId: string; dealerExternalId: number | null };
    employeeId: string;
  }): Promise<void> {
    const { userId, contactId, externalUserId, active, staffRef, employeeId } = input;

    if ((await this.remainingRebinds(userId)) <= 0) {
      this.logger.warn(
        `加好友跨店切换跳过（换绑次数已用完）: user=${userId} binding=${active.id} ` +
          `fromStore=${active.storeId} toStore=${staffRef.storeId} staff=${staffRef.id}`,
      );
      await this.eventService.emit({
        type: 'channel.beautician_switch_skipped',
        userId,
        contactId,
        externalUserId,
        payload: {
          reason: 'REBIND_LIMIT_EXCEEDED',
          contactId,
          externalUserId,
          previousStoreId: active.storeId ?? undefined,
          previousStoreStaffId: active.storeStaffId ?? undefined,
          attemptedStoreId: staffRef.storeId,
          attemptedStoreStaffId: staffRef.id,
        },
      });
      return;
    }

    let created: { id: string; storeId: string | null };
    try {
      created = await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const retired = await tx.channelBinding.updateMany({
          where: { id: active.id, status: 'ACTIVE' },
          data: { status: 'REPLACED' },
        });
        if (retired.count === 0) {
          throw new BusinessException({
            message: '绑定状态已变化，请刷新后重试',
            errorCode: CHANNEL_ERRORS.BINDING_CONFLICT,
          });
        }

        const binding = await tx.channelBinding.create({
          data: {
            userId,
            storeId: staffRef.storeId,
            storeStaffId: staffRef.id,
            staffWecomAddedAt: new Date(),
            dealerExternalId: staffRef.dealerExternalId,
            source: 'WECOM_ADD',
            status: 'ACTIVE',
            switchNoticePendingAt: new Date(),
          },
          select: { id: true, storeId: true },
        });

        await tx.channelBinding.update({
          where: { id: active.id },
          data: { replacedById: binding.id },
        });
        return binding;
      });
    } catch (err) {
      const isP2002 = err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
      const isConflict =
        err instanceof BusinessException && err.errorCode === CHANNEL_ERRORS.BINDING_CONFLICT;
      if (!isP2002 && !isConflict) throw err;

      // 并发：重查 ACTIVE，若已被并发回调切到同一目标门店 + 美容师则幂等收敛（不重复计次/发事件）
      const raced: ActiveBindingRow | null = await this.prisma.channelBinding.findFirst({
        where: { userId, status: 'ACTIVE' },
        select: { id: true, storeId: true, storeStaffId: true, staffWecomAddedAt: true },
      });
      if (
        raced &&
        raced.storeId === staffRef.storeId &&
        raced.storeStaffId === staffRef.id &&
        raced.staffWecomAddedAt != null
      ) {
        return;
      }
      if (isConflict) throw err;
      throw new BusinessException({
        message: '绑定状态已变化，请刷新后重试',
        errorCode: CHANNEL_ERRORS.BINDING_CONFLICT,
      });
    }

    await this.emitBeauticianBound({
      userId,
      contactId,
      externalUserId,
      bindingId: created.id,
      storeId: created.storeId ?? staffRef.storeId,
      storeStaffId: staffRef.id,
      employeeId,
      previousStoreStaffId: active.storeStaffId,
      previousStoreId: active.storeId,
      storeSwitched: true,
    });
  }

  private async overwriteBeautician(
    active: ActiveBindingRow,
    input: {
      userId: string;
      contactId: string;
      externalUserId: string;
      storeStaffId: string;
      /** 新美容师所属门店 id（storeId 为空视为无门店/跨店） */
      staffStoreId: string | null;
      employeeId: string;
      backfilledStore: boolean;
    },
  ): Promise<void> {
    // 防人店错配：已有门店槽位时，只接受属于该门店的美容师；跨店直接跳过（不改门店槽位、不发事件）
    if (active.storeId != null && input.staffStoreId !== active.storeId) {
      this.logger.warn(
        `美容师绑定跳过（跨店）: user=${input.userId} staffId=${input.storeStaffId} staffStoreId=${input.staffStoreId ?? 'null'} bindingStoreId=${active.storeId} binding=${active.id}`,
      );
      return;
    }

    // 幂等：同一好友事件重复（企微 5s 重试）且已确认企微加好友才早退；
    // 若先前是分享继承（staffWecomAddedAt == null），用户实际加企微后必须补写确认时刻并发事件
    if (active.storeStaffId === input.storeStaffId && active.staffWecomAddedAt != null) return;

    const updated = await this.prisma.channelBinding.updateMany({
      where: {
        id: active.id,
        status: 'ACTIVE',
        OR: [
          { storeStaffId: null },
          { storeStaffId: { not: input.storeStaffId } },
          { staffWecomAddedAt: null },
        ],
      },
      data: { storeStaffId: input.storeStaffId, staffWecomAddedAt: new Date() },
    });
    if (updated.count === 0) return;

    await this.emitBeauticianBound({
      userId: input.userId,
      contactId: input.contactId,
      externalUserId: input.externalUserId,
      bindingId: active.id,
      storeId: active.storeId,
      storeStaffId: input.storeStaffId,
      employeeId: input.employeeId,
      previousStoreStaffId: active.storeStaffId,
      backfilledStore: input.backfilledStore,
    });
  }

  private async emitBeauticianBound(input: {
    userId: string;
    contactId: string;
    externalUserId: string;
    bindingId: string;
    storeId: string | null;
    storeStaffId: string;
    employeeId: string;
    previousStoreStaffId?: string | null;
    previousStoreId?: string | null;
    backfilledStore?: boolean;
    storeSwitched?: boolean;
  }): Promise<void> {
    await this.eventService.emit({
      type: 'channel.beautician_bound',
      userId: input.userId,
      contactId: input.contactId,
      externalUserId: input.externalUserId,
      payload: {
        bindingId: input.bindingId,
        storeStaffId: input.storeStaffId,
        employeeId: input.employeeId,
        storeId: input.storeId ?? undefined,
        source: 'WECOM_ADD',
        previousStoreStaffId: input.previousStoreStaffId ?? undefined,
        backfilledStore: input.backfilledStore || undefined,
        storeSwitched: input.storeSwitched ? true : undefined,
        previousStoreId: input.storeSwitched ? (input.previousStoreId ?? undefined) : undefined,
      },
    });
  }

  private async remainingRebinds(userId: string): Promise<number> {
    const since = new Date();
    since.setMonth(since.getMonth() - REBIND_WINDOW_MONTHS);
    // REPLACED 只由换绑（主动换店 / 跨店加好友随美容师切换）产生，直接作换绑次数。
    // 统计 updatedAt（置为 REPLACED 的时刻）而非 createdAt：旧绑定可能是很久以前建立的。
    const used = await this.prisma.channelBinding.count({
      where: { userId, status: 'REPLACED', updatedAt: { gte: since } },
    });
    return Math.max(0, REBIND_LIMIT - used);
  }

  private isStoreUsable(store: { status: string; deletedAt: Date | null }): boolean {
    return store.status === 'ACTIVE' && !store.deletedAt;
  }

  /**
   * 绑定展示的美容师是否属于绑定门店：跨店（binding.storeId 非空且美容师 storeId 不同/为空）视为错配，
   * 展示层按 null 返回。美容师-only 行（binding.storeId 为空）无门店可比，不隐藏。
   */
  private isStoreStaffInBindingStore(binding: {
    storeId?: string | null;
    storeStaff?: { storeId?: string | null } | null;
  }): boolean {
    if (!binding.storeStaff) return true;
    if (!binding.storeId) return true;
    return binding.storeStaff.storeId === binding.storeId;
  }

  private toView(binding: any) {
    const staffVisible = this.isStoreStaffInBindingStore(binding);
    const storeStaffId = staffVisible ? binding.storeStaffId : null;
    const staffWecomAdded = Boolean(storeStaffId && binding.staffWecomAddedAt);
    return {
      id: binding.id,
      storeId: binding.storeId,
      storeStaffId,
      dealerExternalId: binding.dealerExternalId,
      source: binding.source,
      status: binding.status,
      createdAt: binding.createdAt,
      staffWecomAdded,
      staffWecomAddedAt: binding.staffWecomAddedAt ?? null,
      staffDelivery: null as {
        mode: 'PLUGIN' | 'QR';
        configId?: string;
        qrUrl?: string;
        buttonText: string;
      } | null,
      store: binding.store
        ? {
            id: binding.store.id,
            name: binding.store.name,
            address: binding.store.address,
            phone: binding.store.phone,
            latitude: binding.store.latitude,
            longitude: binding.store.longitude,
            liveCode: binding.store.liveCode ?? null,
          }
        : null,
      storeStaff:
        staffVisible && binding.storeStaff
          ? {
              id: binding.storeStaff.id,
              name: binding.storeStaff.name,
              phone: binding.storeStaff.phone,
              employeeId: binding.storeStaff.employee?.id ?? binding.storeStaff.employeeId ?? null,
              avatar: binding.storeStaff.employee?.avatar ?? null,
              title: binding.storeStaff.employee?.title ?? null,
            }
          : null,
    };
  }
}
