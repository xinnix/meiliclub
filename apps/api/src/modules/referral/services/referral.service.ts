import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Prisma } from '@meiliclub/database';
import type { Event } from '@meiliclub/database';
import {
  REFERRAL_CODE_ALPHABET,
  REFERRAL_CODE_LENGTH,
  REFERRAL_REJECT_REASON_META,
  type ReferralBindInput,
} from '@meiliclub/shared';
import { EVENT_RECEIVED, EventService } from '../../event/services/event.service';
import { PrismaService } from '../../../prisma/prisma.service';

/** 归一化手机号：只留数字（比对用，+86/空格/横线容差） */
function normalizePhone(v: string | null | undefined): string {
  return (v ?? '').replace(/\D/g, '').replace(/^86(?=1\d{10}$)/, '');
}

/** 归一化收货地址：去标点空白小写（比对用） */
function normalizeAddress(
  v: { province?: string; city?: string; district?: string; detail?: string } | null | undefined,
): string {
  if (!v) return '';
  return `${v.province ?? ''}${v.city ?? ''}${v.district ?? ''}${v.detail ?? ''}`
    .replace(/[\s\p{P}]/gu, '')
    .toLowerCase();
}

type OrderAddressSnapshot = {
  receiver?: string;
  phone?: string;
  province?: string;
  city?: string;
  district?: string;
  detail?: string;
};

/**
 * 推荐裂变域服务（A-P5）：推荐码、归因绑定、防刷状态机。
 *
 * 职责切分：本服务只管归因链（ReferralRelation）与奖励事件的**发出**；
 * 实际发奖走营销策略引擎（referral.friend_bound 主体=B / referral.first_order_completed
 * 主体=A 各配一条 GRANT_POINTS 策略），金额与频控全部策略配置驱动，本服务不固化数字。
 *
 * 可靠性：@OnEvent 吞异常（绝不炸回 trade 链路）；状态机推进用条件 updateMany（CAS）
 * 防同一用户多单并发双触发；事件 dedupeKey + MarketingRun 唯一索引三层幂等。
 * 运维注记：发奖受 MARKETING_ENGINE_ENABLED 门控——上线活动前先在平台参数打开引擎，
 * 关闭期间完成的首单不会追溯补发（与注册欢迎策略同一口径）。
 */
@Injectable()
export class ReferralService {
  private readonly logger = new Logger(ReferralService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventService: EventService,
  ) {}

  // ─── 推荐码 ────────────────────────────────────────────────────────

  /** 懒生成唯一推荐码（首次进入推荐页/分享时调用；冲突重试 3 次） */
  async getOrCreateCode(userId: string): Promise<string> {
    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { referralCode: true },
    });
    if (existing?.referralCode) return existing.referralCode;

    for (let attempt = 0; attempt < 3; attempt++) {
      const code = this.randomCode();
      try {
        const user = await this.prisma.user.update({
          where: { id: userId },
          data: { referralCode: code },
          select: { referralCode: true },
        });
        return user.referralCode!;
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          continue; // 码碰撞，换一个重试
        }
        throw err;
      }
    }
    throw new Error('推荐码生成失败，请稍后重试');
  }

  private randomCode(): string {
    let code = '';
    for (let i = 0; i < REFERRAL_CODE_LENGTH; i++) {
      code += REFERRAL_CODE_ALPHABET[Math.floor(Math.random() * REFERRAL_CODE_ALPHABET.length)];
    }
    return code;
  }

  // ─── 归因绑定（B 侧）──────────────────────────────────────────────

  /**
   * B 登录后提交推荐码。校验链：码存在 → 非自己 → 非互推环 → 新客（无已支付订单）→
   * 未被归因过（DB 唯一约束兜底）。成功后发 referral.friend_bound（主体=B，新人礼入口）。
   * 幂等：重复提交同一推荐码静默返回成功。
   */
  async bind(userId: string, input: ReferralBindInput): Promise<{ bound: boolean }> {
    const code = input.code.trim().toUpperCase();
    const referrer = await this.prisma.user.findFirst({
      where: { referralCode: code, deletedAt: null },
      select: { id: true, nickname: true, refereeReferral: { select: { referrerId: true } } },
    });
    if (!referrer) throw new BadRequestException('推荐码无效');

    const existing = await this.prisma.referralRelation.findUnique({
      where: { refereeId: userId },
    });
    if (existing) {
      if (existing.referrerId === referrer.id) return { bound: true }; // 幂等重放
      throw new BadRequestException('你已绑定过其他好友的推荐');
    }
    if (referrer.id === userId) throw new BadRequestException('不能使用自己的推荐码');
    if (referrer.refereeReferral?.referrerId === userId) {
      throw new BadRequestException('不能与该好友互相推荐');
    }

    // 新客口径（§7.7）：此前没有任何现金实付订单（含已退款——曾经付过即不算新客；
    // 排除 0 元券单/积分单/到店券单，避免用户先领 0 元新人礼被误判成老客）
    const paidCount = await this.prisma.order.count({
      where: {
        userId,
        paidAt: { not: null },
        totalAmountFen: { gt: 0 },
        source: { notIn: ['COUPON_REDEEM', 'STORE_COUPON', 'POINTS_REDEEM'] },
      },
    });
    if (paidCount > 0) throw new BadRequestException('本活动仅限新客参与');

    const referee = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { phone: true },
    });

    const relation = await this.prisma.referralRelation.create({
      data: {
        referrerId: referrer.id,
        refereeId: userId,
        boundSource: input.source,
        refereePhone: referee?.phone ?? null,
      },
    });

    void this.eventService.emit({
      type: 'referral.friend_bound',
      source: 'miniapp',
      userId,
      dedupeKey: `referral-bound:${userId}`,
      payload: { referralId: relation.id, referrerId: referrer.id, boundSource: input.source },
    });
    this.logger.log(`推荐归因建立：B=${userId} ← A=${referrer.id}（${input.source}）`);
    return { bound: true };
  }

  // ─── C 端查询（推荐页）──────────────────────────────────────────

  /** 推荐页总览：我的码、双方奖励配置（取自启用策略）、统计、最近完成 */
  async getOverview(userId: string) {
    const referralCode = await this.getOrCreateCode(userId);

    // 奖励力度完全跟随策略配置（未配置 → null，前端显示通用文案）
    // 积分与兑换卡并存：同事件的 GRANT_POINTS / GRANT_COUPON 策略都聚合展示
    const strategies = await this.prisma.marketingStrategy.findMany({
      where: {
        triggerEventType: {
          in: [
            'referral.friend_bound',
            'referral.first_order_completed',
            'referral.friend_first_order_completed',
          ],
        },
        action: { in: ['GRANT_POINTS', 'GRANT_COUPON'] },
        status: 'ENABLED',
        deletedAt: null,
      },
      select: {
        triggerEventType: true,
        action: true,
        grantPointsAmount: true,
        frequencyCap: true,
        couponTemplate: { select: { name: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    const friendBound = strategies.find((s) => s.triggerEventType === 'referral.friend_bound');
    // 被推荐人视角的首单奖励事件（B 新人奖励按首单发放的入口）
    const friendFirstOrder = strategies.find(
      (s) => s.triggerEventType === 'referral.friend_first_order_completed',
    );
    // 同一事件可同时挂积分与券策略，按 action 分别取（createdAt asc 的第一条不一定是券）
    const firstOrderStrategies = strategies.filter(
      (s) => s.triggerEventType === 'referral.first_order_completed',
    );
    const pointsOf = (s?: (typeof strategies)[number]) =>
      s?.action === 'GRANT_POINTS' ? (s.grantPointsAmount ?? null) : null;
    const couponNameOf = (s?: (typeof strategies)[number]) =>
      s?.action === 'GRANT_COUPON' ? (s.couponTemplate?.name ?? null) : null;
    const firstOrderPoints = firstOrderStrategies.find((s) => s.action === 'GRANT_POINTS');
    const firstOrderCoupon = firstOrderStrategies.find((s) => s.action === 'GRANT_COUPON');

    const [total, completed, latest] = await Promise.all([
      this.prisma.referralRelation.count({
        where: { referrerId: userId, status: { in: ['BOUND', 'COMPLETED'] } },
      }),
      this.prisma.referralRelation.count({
        where: { referrerId: userId, status: 'COMPLETED' },
      }),
      this.prisma.referralRelation.findFirst({
        where: { referrerId: userId, status: 'COMPLETED' },
        orderBy: { rewardedAt: 'desc' },
        include: { referee: { select: { nickname: true, avatar: true } } },
      }),
    ]);

    return {
      referralCode,
      rewardForReferee: pointsOf(friendBound),
      rewardForReferrer: pointsOf(firstOrderPoints),
      // 兑换卡奖励名（null = 未配置券策略；好友的新人券按首单完成发放）
      couponRewardForReferee: couponNameOf(friendBound) ?? couponNameOf(friendFirstOrder) ?? null,
      couponRewardForReferrer: couponNameOf(firstOrderCoupon) ?? null,
      monthlyCap:
        firstOrderPoints &&
        firstOrderPoints.frequencyCap &&
        typeof firstOrderPoints.frequencyCap === 'object'
          ? (((firstOrderPoints.frequencyCap as Record<string, unknown>).perUserCount as number) ??
            null)
          : null,
      stats: { total, completed },
      latestCompleted: latest
        ? {
            refereeNickname: latest.referee.nickname,
            refereeAvatar: latest.referee.avatar,
            rewardedAt: latest.rewardedAt?.toISOString() ?? null,
          }
        : null,
    };
  }

  /** 我的推荐列表（推荐人视角） */
  async listMyReferrals(userId: string, page = 1, pageSize = 20) {
    const where = { referrerId: userId };
    const [items, total] = await Promise.all([
      this.prisma.referralRelation.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { referee: { select: { id: true, nickname: true, avatar: true } } },
      }),
      this.prisma.referralRelation.count({ where }),
    ]);
    // 返回形状对齐 points REST 范式（{ data, total, page, pageSize }），小程序端 res.data 即列表
    return {
      data: items.map((r) => ({
        id: r.id,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
        referee: { nickname: r.referee.nickname ?? '微信用户', avatar: r.referee.avatar },
        rejectReason: r.rejectReason
          ? (REFERRAL_REJECT_REASON_META[r.rejectReason]?.label ?? r.rejectReason)
          : null,
      })),
      total,
      page,
      pageSize,
    };
  }

  // ─── 首单完成 → 推荐人奖励（事件驱动）────────────────────────────

  /**
   * 监听统一事件流：trade.order_completed（确认收货/到店核销/兑换单核销三路出口）。
   * 仅现金单（有 paidAt 且金额>0，0 元兑换单天然排除）计入首单口径。
   * 防刷（§7.7）：同手机号 / 同收货人电话 / 同归一化地址，与推荐人其他已完成推荐比对。
   */
  @OnEvent(EVENT_RECEIVED, { async: true })
  async onEventReceived(event: Event): Promise<void> {
    if (event.type !== 'trade.order_completed') return;
    try {
      await this.handleOrderCompleted(event);
    } catch (err) {
      this.logger.warn(`推荐首单奖励处理失败 event=${event.id}: ${(err as Error).message}`);
    }
  }

  private async handleOrderCompleted(event: Event): Promise<void> {
    const orderId = (event.payload as { orderId?: string } | null)?.orderId;
    if (!orderId) return;

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderNo: true,
        userId: true,
        totalAmountFen: true,
        paidAt: true,
        addressSnapshot: true,
      },
    });
    // 首单口径：真实支付且已完成（0 元兑换单 paidAt 为空，天然排除）
    if (!order?.userId || !order.paidAt || order.totalAmountFen <= 0) return;

    const relation = await this.prisma.referralRelation.findUnique({
      where: { refereeId: order.userId },
    });
    if (!relation || relation.status !== 'BOUND') return;

    const rejectReason = await this.detectFraud(relation, order.userId, order.addressSnapshot);

    // CAS：多单并发完成时只有一单能推进状态机
    const cas = await this.prisma.referralRelation.updateMany({
      where: { id: relation.id, status: 'BOUND' },
      data: rejectReason
        ? { status: 'REJECTED', rejectReason, firstOrderId: order.id, firstOrderNo: order.orderNo }
        : {
            status: 'COMPLETED',
            firstOrderId: order.id,
            firstOrderNo: order.orderNo,
            rewardedAt: new Date(),
          },
    });
    if (cas.count === 0) return; // 已被并发请求处理

    if (rejectReason) {
      this.logger.warn(
        `推荐不计奖：relation=${relation.id} B=${order.userId} 原因=${rejectReason}`,
      );
      return;
    }

    // 奖励事件主体=推荐人 A（引擎按 event.userId 把奖励发给 A）
    void this.eventService.emit({
      type: 'referral.first_order_completed',
      source: 'miniapp',
      userId: relation.referrerId,
      dedupeKey: `referral-first-order:${relation.id}`,
      payload: {
        referralId: relation.id,
        referrerId: relation.referrerId,
        refereeId: order.userId,
        orderId: order.id,
        orderNo: order.orderNo,
        amountFen: order.totalAmountFen,
      },
    });
    // 双投递：同一防刷结论的被推荐人视角（主体=B），承载按首单发放的新人奖励（如兑换卡）
    void this.eventService.emit({
      type: 'referral.friend_first_order_completed',
      source: 'miniapp',
      userId: order.userId,
      dedupeKey: `referral-friend-first-order:${relation.id}`,
      payload: {
        referralId: relation.id,
        referrerId: relation.referrerId,
        refereeId: order.userId,
        orderId: order.id,
        orderNo: order.orderNo,
        amountFen: order.totalAmountFen,
      },
    });
    this.logger.log(
      `推荐首单达成：relation=${relation.id} A=${relation.referrerId} ← B=${order.userId}（订单 ${order.orderNo}）`,
    );
  }

  /** 防刷比对：与推荐人其他已完成推荐的同手机号/收货人/地址碰撞则返回拒绝原因 */
  private async detectFraud(
    relation: { id: string; referrerId: string; refereePhone: string | null },
    refereeId: string,
    addressSnapshot: Prisma.JsonValue | null,
  ): Promise<string | null> {
    const [referee, siblings] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: refereeId }, select: { phone: true } }),
      this.prisma.referralRelation.findMany({
        where: { referrerId: relation.referrerId, status: 'COMPLETED', id: { not: relation.id } },
        select: { refereePhone: true, firstOrderId: true },
      }),
    ]);

    const phones = new Set(
      siblings.map((s) => normalizePhone(s.refereePhone)).filter((v) => v.length >= 7), // 过短视为未采集，防误杀
    );
    const myPhone = normalizePhone(referee?.phone) || normalizePhone(relation.refereePhone);
    if (myPhone && phones.has(myPhone)) return 'DUPLICATE_PHONE';

    const mySnapshot = (addressSnapshot as OrderAddressSnapshot | null) ?? null;
    if (mySnapshot && siblings.length > 0) {
      const firstOrderIds = siblings.map((s) => s.firstOrderId).filter((v): v is string => !!v);
      const siblingOrders = await this.prisma.order.findMany({
        where: { id: { in: firstOrderIds } },
        select: { addressSnapshot: true },
      });
      const siblingPhones = new Set(
        siblingOrders
          .map((o) => normalizePhone((o.addressSnapshot as OrderAddressSnapshot | null)?.phone))
          .filter((v) => v.length >= 7),
      );
      const siblingAddresses = new Set(
        siblingOrders.map((o) =>
          normalizeAddress(o.addressSnapshot as OrderAddressSnapshot | null),
        ),
      );

      if (normalizePhone(mySnapshot.phone) && siblingPhones.has(normalizePhone(mySnapshot.phone))) {
        return 'DUPLICATE_CONSIGNEE';
      }
      const myAddress = normalizeAddress(mySnapshot);
      if (myAddress && siblingAddresses.has(myAddress)) return 'DUPLICATE_ADDRESS';
    }
    return null;
  }
}
