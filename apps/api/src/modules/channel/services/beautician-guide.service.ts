import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import type { AdvisorDelivery, OrderBeauticianGuideResponse } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../shared/services/redis.service';
import { SettingsService } from '../../settings/settings.service';
import { AdvisorAssignService } from '../../employee/services/advisor-assign.service';
import { WecomApiService } from '../../wecom/services/wecom-api.service';
import type { ChannelBindingService } from './channel-binding.service';

/** 企微 externalcontact/get follow_user 列表短期缓存（秒） */
const FOLLOW_USERS_CACHE_TTL_SECONDS = 60;
const FOLLOW_USERS_CACHE_PREFIX = 'wecom:ext_follow_users:';

interface ActiveContactRecord {
  id: string;
  externalUserId: string | null;
  ownerEmployeeId: string | null;
  metadata: unknown;
}

interface ResolvedStaff {
  id: string;
  name: string;
  storeId: string | null;
  employee: {
    id: string;
    wecomUserid: string;
    avatar: string | null;
    title: string | null;
    isActive: boolean;
  } | null;
}

interface ResolvedStore {
  id: string;
  name: string;
  status: string;
  deletedAt: Date | null;
  liveCode: {
    id: string;
    name: string;
    qrUrl: string | null;
    status: string;
  } | null;
}

/**
 * 购后/绑店美容师企微引导服务：
 * - 三层判定用户是否已加目标美容师的企微好友：
 *   1. 本地 ChannelBinding(ACTIVE) 指向该美容师且 staffWecomAddedAt != null + 存在有效未流失 Contact；
 *   2. 本地有效 Contact.ownerEmployeeId === employee.id；
 *   3. 多员工好友盲区补齐：有有效 Contact.externalUserId 时按需调用企微 getExternalContact（60s Redis 缓存，失败降级未加）检查 follow_user[]。
 * - 三级投递降级：
 *   1. 目标美容师配对有效 Employee → 复用 AdvisorAssignService.ensureDeliveryForEmployee（PLUGIN/QR 双模个人码）；
 *   2. 美容师未配对/个人码失败/仅绑门店 → 门店 ACTIVE LiveCode 二维码（需确认尚无该店任意美容师好友）；
 *   3. 都无 → shouldGuide=false。
 */
@Injectable()
export class BeauticianGuideService {
  private readonly logger = new Logger(BeauticianGuideService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    @Optional() private readonly redis?: RedisService,
    @Optional()
    @Inject(forwardRef(() => AdvisorAssignService))
    private readonly advisorAssign?: AdvisorAssignService,
    @Optional()
    @Inject(forwardRef(() => WecomApiService))
    private readonly wecomApi?: WecomApiService,
  ) {}

  /**
   * 购后引导加美容师企微（GET /mall/orders/:orderNo/beautician-guide）：
   * 优先按订单归属快照（beauticianExternalId / attributionStoreId / storeExternalId）定位，
   * 缺省回落用户当前 ACTIVE ChannelBinding。
   */
  async getOrderBeauticianGuide(
    userId: string,
    orderNo: string,
    host?: string,
  ): Promise<OrderBeauticianGuideResponse> {
    const order = await this.prisma.order.findFirst({
      where: { orderNo, userId },
      select: {
        id: true,
        orderNo: true,
        attributionStoreId: true,
        storeExternalId: true,
        beauticianExternalId: true,
      },
    });
    if (!order) {
      throw new NotFoundException('订单不存在');
    }

    const binding = await this.prisma.channelBinding.findFirst({
      where: { userId, status: 'ACTIVE' },
      select: {
        id: true,
        storeId: true,
        storeStaffId: true,
        staffWecomAddedAt: true,
        store: {
          select: {
            id: true,
            name: true,
            status: true,
            deletedAt: true,
            liveCode: { select: { id: true, name: true, qrUrl: true, status: true } },
          },
        },
        storeStaff: {
          select: {
            id: true,
            name: true,
            storeId: true,
            isActive: true,
            employee: {
              select: { id: true, wecomUserid: true, avatar: true, title: true, isActive: true },
            },
          },
        },
      },
    });

    // 1. 解析目标美容师：订单快照 beauticianExternalId 优先，无则回落当前 ACTIVE 绑定
    let targetStaff: ResolvedStaff | null = null;
    let staffStore: ResolvedStore | null = null;
    if (order.beauticianExternalId != null) {
      const found = await this.prisma.storeStaff.findFirst({
        where: { externalId: order.beauticianExternalId, isActive: true },
        select: {
          id: true,
          name: true,
          storeId: true,
          employee: {
            select: { id: true, wecomUserid: true, avatar: true, title: true, isActive: true },
          },
          store: {
            select: {
              id: true,
              name: true,
              status: true,
              deletedAt: true,
              liveCode: { select: { id: true, name: true, qrUrl: true, status: true } },
            },
          },
        },
      });
      if (found) {
        targetStaff = found;
        staffStore = found.store ?? null;
      }
    }
    if (!targetStaff && binding?.storeStaff?.isActive) {
      targetStaff = binding.storeStaff;
    }

    // 2. 解析归属门店：订单快照优先，回落美容师门店 / 当前绑定门店
    let targetStore: ResolvedStore | null = null;
    if (order.attributionStoreId) {
      targetStore = await this.prisma.store.findFirst({
        where: { id: order.attributionStoreId, status: 'ACTIVE', deletedAt: null },
        select: {
          id: true,
          name: true,
          status: true,
          deletedAt: true,
          liveCode: { select: { id: true, name: true, qrUrl: true, status: true } },
        },
      });
    } else if (order.storeExternalId != null) {
      targetStore = await this.prisma.store.findFirst({
        where: { externalId: order.storeExternalId, status: 'ACTIVE', deletedAt: null },
        select: {
          id: true,
          name: true,
          status: true,
          deletedAt: true,
          liveCode: { select: { id: true, name: true, qrUrl: true, status: true } },
        },
      });
    }
    if (!targetStore && staffStore && this.isStoreUsable(staffStore)) {
      targetStore = staffStore;
    }
    if (!targetStore && binding?.store && this.isStoreUsable(binding.store)) {
      targetStore = binding.store;
    }

    const storeName = targetStore?.name ?? null;
    const staffView = targetStaff
      ? {
          id: targetStaff.id,
          name: targetStaff.name,
          avatar: targetStaff.employee?.avatar ?? null,
          title: targetStaff.employee?.title ?? null,
          employeeId: targetStaff.employee?.id ?? null,
        }
      : null;

    // 3. 目标美容师配对有效企微员工 → 三层判定 + 下发个人专属活码/插件
    if (targetStaff?.employee?.isActive && targetStaff.employee.wecomUserid) {
      const alreadyAdded = await this.isUserWecomFriendOfEmployee(
        userId,
        targetStaff.employee,
        binding,
        targetStaff.id,
      );
      if (alreadyAdded) {
        return {
          shouldGuide: false,
          alreadyAdded: true,
          targetType: null,
          storeName,
          staff: staffView,
          delivery: null,
        };
      }

      const personalDelivery = await this.resolvePersonalDelivery(targetStaff.employee.id, host);
      if (personalDelivery) {
        return {
          shouldGuide: true,
          alreadyAdded: false,
          targetType: 'STAFF',
          storeName,
          staff: staffView,
          delivery: personalDelivery,
        };
      }
      // 个人活码获取失败：自动降级走二级门店活码兜底
    }

    // 4. 二级兜底：归属门店存在启用中活码且用户尚无该店任意在职美容师好友证据
    if (targetStore && targetStore.liveCode?.status === 'ACTIVE' && targetStore.liveCode.qrUrl) {
      const alreadyStoreFriend = await this.hasAnyActiveStoreStaffFriend(
        userId,
        targetStore.id,
        binding,
      );
      if (alreadyStoreFriend) {
        return {
          shouldGuide: false,
          alreadyAdded: true,
          targetType: null,
          storeName,
          staff: staffView,
          delivery: null,
        };
      }
      return {
        shouldGuide: true,
        alreadyAdded: false,
        targetType: 'STORE',
        storeName,
        staff: staffView,
        delivery: {
          mode: 'QR',
          qrUrl: targetStore.liveCode.qrUrl,
          buttonText: '加门店美容师',
        },
      };
    }

    // 5. 三级兜底：无可用码 → 隐藏
    return {
      shouldGuide: false,
      alreadyAdded: false,
      targetType: null,
      storeName,
      staff: staffView,
      delivery: null,
    };
  }

  /**
   * 扩展 GET /channel/binding 响应：补齐 staffWecomAdded 与待加企微时的个人投递信息 staffDelivery，
   * 供「我的门店」页 BeauticianGuideCard 准确区分「已加企微」与「分享继承待加企微」。
   */
  async enrichBindingForMine(
    userId: string,
    result: Awaited<ReturnType<ChannelBindingService['getMine']>>,
    host?: string,
  ) {
    const binding = result.binding;
    if (!binding || !binding.storeStaff) {
      return result;
    }

    const employeeId = binding.storeStaff.employeeId ?? null;
    // 已有 staffWecomAddedAt：仅当用户存在明确已流失 Contact 且无有效 Contact 时视为已删除
    if (binding.staffWecomAdded) {
      return result;
    }

    // 分享继承待加企微（staffWecomAddedAt == null）：交叉核验是否其实已是好友，未加则下发个人码
    if (employeeId) {
      const employee = await this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: { id: true, wecomUserid: true, isActive: true },
      });
      if (employee?.isActive && employee.wecomUserid) {
        const alreadyAdded = await this.isUserWecomFriendOfEmployee(
          userId,
          employee,
          { storeStaffId: binding.storeStaffId, staffWecomAddedAt: null },
          binding.storeStaffId,
        );
        if (alreadyAdded) {
          return {
            ...result,
            binding: {
              ...binding,
              staffWecomAdded: true,
              staffDelivery: null,
            },
          };
        }

        const staffDelivery = await this.resolvePersonalDelivery(employee.id, host);
        return {
          ...result,
          binding: {
            ...binding,
            staffWecomAdded: false,
            staffDelivery,
          },
        };
      }
    }

    return {
      ...result,
      binding: {
        ...binding,
        staffWecomAdded: false,
        staffDelivery: null,
      },
    };
  }

  /**
   * 三层判定用户是否已加目标员工（美容师配对 Employee）的企微好友。
   */
  async isUserWecomFriendOfEmployee(
    userId: string,
    employee: { id: string; wecomUserid: string },
    binding: { storeStaffId: string | null; staffWecomAddedAt?: Date | null } | null,
    targetStoreStaffId: string | null,
  ): Promise<boolean> {
    const activeContacts = await this.loadActiveContacts(userId);
    if (activeContacts.length === 0) return false;

    // 层 1：本地绑定已确认加好友（staffWecomAddedAt != null）且存在有效未流失 Contact
    if (
      targetStoreStaffId &&
      binding?.storeStaffId === targetStoreStaffId &&
      binding.staffWecomAddedAt != null
    ) {
      return true;
    }

    // 层 2：本地有效 Contact.ownerEmployeeId 直接命中
    if (activeContacts.some((c) => c.ownerEmployeeId === employee.id)) {
      return true;
    }

    // 层 3：多员工好友盲区补齐（有 externalUserId 但 owner 为他人 → 调企微 getExternalContact 查 follow_user）
    const primaryExtId = activeContacts[0]?.externalUserId;
    if (primaryExtId && employee.wecomUserid) {
      return this.checkWecomFollowUser(primaryExtId, employee.wecomUserid);
    }
    return false;
  }

  /** 二级门店活码兜底前确认：用户是否已与该门店任意在职美容师存在有效企微好友关系 */
  private async hasAnyActiveStoreStaffFriend(
    userId: string,
    storeId: string,
    binding: { storeStaffId: string | null; staffWecomAddedAt?: Date | null } | null,
  ): Promise<boolean> {
    const activeContacts = await this.loadActiveContacts(userId);
    if (activeContacts.length === 0) return false;

    const storeStaffs = await this.prisma.storeStaff.findMany({
      where: { storeId, isActive: true, employeeId: { not: null } },
      select: { id: true, employeeId: true },
    });
    if (storeStaffs.length === 0) return false;

    const staffIdSet = new Set(storeStaffs.map((s) => s.id));
    if (
      binding?.storeStaffId &&
      binding.staffWecomAddedAt != null &&
      staffIdSet.has(binding.storeStaffId)
    ) {
      return true;
    }

    const empIdSet = new Set(
      storeStaffs.map((s) => s.employeeId).filter((v): v is string => Boolean(v)),
    );
    return activeContacts.some((c) => c.ownerEmployeeId != null && empIdSet.has(c.ownerEmployeeId));
  }

  /** 读取用户全部有效（非 ARCHIVED、externalUserId 非空、未标记 lostExternalAt 删好友）的 Contact */
  private async loadActiveContacts(userId: string): Promise<ActiveContactRecord[]> {
    const user = await this.prisma.user
      .findUnique({ where: { id: userId }, select: { unionid: true } })
      .catch(() => null);
    const contacts = await this.prisma.contact.findMany({
      where: {
        OR: [{ userId }, ...(user?.unionid ? [{ unionId: user.unionid }] : [])],
        externalUserId: { not: null },
        status: { not: 'ARCHIVED' },
      },
      select: {
        id: true,
        externalUserId: true,
        ownerEmployeeId: true,
        metadata: true,
      },
      orderBy: { lastActiveAt: 'desc' },
    });
    return contacts.filter((c) => {
      const meta = (c.metadata as Record<string, unknown> | null) ?? null;
      return Boolean(c.externalUserId) && !meta?.lostExternalAt;
    });
  }

  /**
   * 企微 API 按需校验 externalUserId 的 follow_user 列表是否包含目标员工 wecomUserid。
   * 60s Redis 缓存；未配置凭证/Redis 不可用/企微报错（如 84061）一律降级返回 false。
   */
  private async checkWecomFollowUser(
    externalUserId: string,
    targetWecomUserid: string,
  ): Promise<boolean> {
    if (!this.wecomApi) return false;
    const cacheKey = `${FOLLOW_USERS_CACHE_PREFIX}${externalUserId}`;

    // 1. 读缓存
    if (this.redis) {
      try {
        const cached = await this.redis.get<string | string[]>(cacheKey);
        const parsed = typeof cached === 'string' ? JSON.parse(cached) : cached;
        if (Array.isArray(parsed)) {
          return parsed.includes(targetWecomUserid);
        }
      } catch (err) {
        this.logger.debug(
          `读取 follow_user 缓存失败（忽略）: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    // 2. 调企微 externalcontact/get
    const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
    const secret =
      this.settings.get('WX_WORK_SIDEBAR_SECRET') || this.settings.get('WX_WORK_SECRET') || '';
    if (!corpId || !secret) return false;

    try {
      const token = await this.wecomApi.getAccessToken(corpId, secret);
      const data = await this.wecomApi.getExternalContact(token, externalUserId);
      const followUsers: string[] = Array.isArray(data?.follow_user)
        ? data.follow_user
            .map((item: { userid?: unknown }) =>
              typeof item?.userid === 'string' ? item.userid : null,
            )
            .filter((v: string | null): v is string => Boolean(v))
        : [];

      if (this.redis) {
        await this.redis
          .set(cacheKey, JSON.stringify(followUsers), FOLLOW_USERS_CACHE_TTL_SECONDS)
          .catch(() => undefined);
      }
      return followUsers.includes(targetWecomUserid);
    } catch (err) {
      this.logger.warn(
        `企微 getExternalContact 校验好友关系失败（降级按未加处理）externalUserId=${externalUserId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return false;
    }
  }

  /** 复用 AdvisorAssignService 的单员工投递能力（PLUGIN/QR 双模） */
  private async resolvePersonalDelivery(
    employeeId: string,
    host?: string,
  ): Promise<AdvisorDelivery | null> {
    if (!this.advisorAssign) return null;
    try {
      const delivery = await this.advisorAssign.ensureDeliveryForEmployee(employeeId, host);
      if (!delivery || (!delivery.configId && !delivery.qrUrl)) return null;
      return {
        ...delivery,
        buttonText: delivery.mode === 'PLUGIN' ? '添加专属美容师' : '长按识别添加美容师',
      };
    } catch (err) {
      this.logger.warn(
        `美容师个人企微活码解析失败 employeeId=${employeeId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  }

  private isStoreUsable(store: { status: string; deletedAt: Date | null }): boolean {
    return store.status === 'ACTIVE' && !store.deletedAt;
  }
}
