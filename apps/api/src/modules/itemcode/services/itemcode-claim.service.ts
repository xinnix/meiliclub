import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import { type ClaimResult, type ClaimRevokedEvent } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { ChannelBindingService } from '../../channel/services/channel-binding.service';
import { EventService } from '../../event/services/event.service';
import { PointsService } from '../../points/services/points.service';
import { SettingsService } from '../../settings/settings.service';
import {
  ItemcodeApiError,
  ItemcodeClientService,
  ItemcodeConflictError,
} from './itemcode-client.service';
import { ItemcodePointsService } from './itemcode-points.service';

/** 领取流水停留 PENDING 超过该时长的，才由补发任务处理（给同步响应留窗口） */
export const PENDING_RETRY_AFTER_MS = 2 * 60 * 1000;
/** 单轮补发最多处理行数 */
const RECONCILE_BATCH = 50;
/** 补发尝试上限：超过后停止自动处理（人工介入，后台可见 attemptCount/lastError） */
export const MAX_RECONCILE_ATTEMPTS = 100;

/** 领取响应的门店绑定视图（W3 小程序引导判断用） */
export interface ClaimOutcomeBinding {
  /** 本次领取是否新建/补填了门店绑定（ITEMCODE_SCAN 路径；幂等路径=流水审计列有无） */
  changed: boolean;
  storeId: string | null;
  storeName: string | null;
  /** 已绑美容师时前端不引导 */
  storeStaffId: string | null;
}

/** 领取编排对调用方的统一出参：状态对齐 ItemcodeClaimStatus */
export interface ClaimOutcome {
  status: 'POSTED' | 'PENDING' | 'FAILED';
  /** 幂等键（前端轮询 getClaimOutcome 用；同步确认路径必有值） */
  claimRequestId?: string;
  /** 入账积分（POSTED 时有值） */
  points?: number;
  /** 失败原因（FAILED 时有值：中台冲突码或本地校验标记） */
  reason?: string;
  /** 门店绑定视图（POSTED 时带；构建失败时降级省略） */
  binding?: ClaimOutcomeBinding;
}

/** 撤销通知处理结果：processed=扣回完成 / duplicate=重复投递 / unmatched=本地无对应流水 */
export type RevokeResult = 'processed' | 'duplicate' | 'unmatched';

/**
 * 扫码验真领积分编排（A-P1，itemcode-mall-plan §7.4）。
 *
 * 铁律 3：先核销后发分。本地先写 PENDING 流水（claimRequestId 先落库固定——
 * 这是幂等边界，重试复用同一值），再调中台 code.claim；成功后本地事务内
 * 入账（幂等键 = claimId）+ 流水置 POSTED + 发 identity.code_verified。
 * 核销结果未知（传输断链）时流水停在 PENDING，由补发任务按 claimRequestId
 * 查 code.claim.get 补入账（用户看到「稍后到账」）。
 *
 * 退货撤销（claim.revoked）经签名入站端点进来，收件箱幂等接收后扣回积分
 * （N6：允许扣成负数，幂等键 = 撤销事件 id）。
 */
@Injectable()
export class ItemcodeClaimService {
  private readonly logger = new Logger(ItemcodeClaimService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: ItemcodeClientService,
    private readonly points: PointsService,
    private readonly events: EventService,
    private readonly settings: SettingsService,
    private readonly itemcodePoints: ItemcodePointsService,
    private readonly channelBinding: ChannelBindingService,
  ) {}

  // ============================================
  // 查码（品牌路由 + 验真页，匿名可调，限频在 controller 层）
  // ============================================

  /** 查码品牌（只解密不写流水；入口页品牌路由用） */
  inspectCode(code: string) {
    return this.client.codeInspect({ code });
  }

  /**
   * 品牌路由判定（定制方案 §3.4）：码品牌 = 部署品牌 → 本小程序验真领取；
   * 否则提示去对应品牌小程序（跨品牌跳转的目标 appid 映射随多品牌上线再补）。
   * 未配置部署品牌（ITEMCODE_BRAND_ID 为空）时一律按本品牌处理——单品牌部署的
   * 兜底，避免配置缺失把所有码都拒之门外。
   */
  async routeCode(code: string): Promise<{
    action: 'self' | 'other';
    brandId: number;
    brandName: string;
  }> {
    const inspect = await this.inspectCode(code);
    const configuredBrand = Number(this.settings.get('ITEMCODE_BRAND_ID'));
    const isOwn =
      !Number.isFinite(configuredBrand) ||
      configuredBrand <= 0 ||
      inspect.brandId === configuredBrand;
    return {
      action: isOwn ? 'self' : 'other',
      brandId: inspect.brandId,
      brandName: inspect.brandName,
    };
  }

  /** 验真（中台写验真流水并触发窜货预警；验真页展示） */
  verifyCode(code: string, coords?: { latitude?: number | null; longitude?: number | null }) {
    return this.client.codeVerify({
      code,
      latitude: coords?.latitude ?? null,
      longitude: coords?.longitude ?? null,
    });
  }

  /**
   * 验真（小程序端包装）：附加商城计算的积分数额（售价 × 类别/默认倍率，2026-12-01
   * 积分主权迁商城）。mallBuyPoints 为 null = 无法计算（产品未同步/售价缺失），
   * 前端回退展示中台 buyPoint（与 claim 入账的兜底口径一致）。
   */
  async verifyForApp(
    code: string,
    coords?: { latitude?: number | null; longitude?: number | null },
  ) {
    const result = await this.verifyCode(code, coords);
    const computed = await this.itemcodePoints.computeByProductId(result.productId);
    return {
      ...result,
      mallBuyPoints: computed?.buyPoints ?? null,
      mallSalePoints: computed?.salePoints ?? null,
    };
  }

  // ============================================
  // 领取
  // ============================================

  /**
   * 领取编排。调用前提：用户已登录；手机号从 User.phone 取（D14 门槛），
   * 未绑定则抛 400（前端引导去绑定手机号）。
   */
  async claimForUser(userId: string, code: string): Promise<ClaimOutcome> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('用户不存在');
    if (!user.phone) {
      throw new BadRequestException('请先绑定手机号后再领取积分');
    }

    // 防双击/重进：同用户同码存在活跃流水时直接返回既有状态，不再发新核销请求
    const active = await this.prisma.itemcodeClaimLedger.findFirst({
      where: { userId, code, status: { in: ['PENDING', 'POSTED'] } },
      orderBy: { createdAt: 'desc' },
    });
    if (active) {
      return this.outcomeOf(active);
    }

    // 幂等键先落库固定，再调中台——补发与重试都复用同一个 claimRequestId
    const claimRequestId = crypto.randomUUID();
    const ledger = await this.prisma.itemcodeClaimLedger.create({
      data: { claimRequestId, code, userId, phone: user.phone, status: 'PENDING' },
    });

    let result: ClaimResult;
    try {
      result = await this.client.codeClaim({
        code,
        claimRequestId,
        memberRef: userId,
        phone: user.phone,
      });
    } catch (e) {
      if (e instanceof ItemcodeConflictError) {
        // 中台明确拒绝（已领/已售/过期/质量问题）——终态，把原因交给前端展示
        await this.prisma.itemcodeClaimLedger.update({
          where: { id: ledger.id },
          data: { status: 'FAILED', lastError: `${e.code}: ${e.message}` },
        });
        return { status: 'FAILED', claimRequestId, reason: e.code };
      }
      // 传输失败/超时/配置缺失：核销结果未知，保持 PENDING 交给补发任务
      this.logger.warn(
        `核销请求未确认（流水 ${ledger.id} 保持 PENDING）：${e instanceof Error ? e.message : e}`,
      );
      await this.prisma.itemcodeClaimLedger.update({
        where: { id: ledger.id },
        data: { lastError: e instanceof Error ? e.message : String(e) },
      });
      return { status: 'PENDING', claimRequestId };
    }

    const outcome = await this.postClaim({ id: ledger.id, userId, code }, result, {
      checkBrand: true,
    });
    return { ...outcome, claimRequestId };
  }

  /**
   * 核销确认 → 本地入账（事务）：积分入账（幂等键 = claimId）+ 流水 POSTED + 发事件。
   * 品牌二次校验（checkBrand）：码品牌 ≠ 平台参数部署品牌 → 不入账（FAILED），
   * 防御凭据/路由错位。补发路径（claim.get 契约无 brandId）跳过——mono 侧凭据
   * 绑定品牌已在核销时兜底。
   */
  private async postClaim(
    ledger: { id: string; userId: string; code: string },
    result: ClaimResult,
    opts: { checkBrand: boolean },
  ): Promise<ClaimOutcome> {
    const configuredBrand = Number(this.settings.get('ITEMCODE_BRAND_ID'));
    if (
      opts.checkBrand &&
      Number.isFinite(configuredBrand) &&
      configuredBrand > 0 &&
      result.brandId !== configuredBrand
    ) {
      this.logger.error(
        `品牌不符拒绝入账：中台返回 brandId=${result.brandId}，部署品牌=${configuredBrand}（流水 ${ledger.id}）`,
      );
      await this.prisma.itemcodeClaimLedger.update({
        where: { id: ledger.id },
        data: {
          status: 'FAILED',
          claimId: result.claimId,
          brandId: result.brandId,
          lastError: `BRAND_MISMATCH_LOCAL: 码品牌 ${result.brandId} 与部署品牌 ${configuredBrand} 不符`,
        },
      });
      return { status: 'FAILED', reason: 'BRAND_MISMATCH_LOCAL' };
    }

    // 积分以商城计算为准（售价 × 类别/默认倍率，2026-12-01 积分主权迁商城）；
    // 无法计算（productId 缺失/产品未同步/售价缺失）时回退中台数额兜底，不丢积分
    const computed = await this.itemcodePoints.computeByProductId(result.productId);
    const buyPoints = computed?.buyPoints ?? result.points;
    const salePoints = computed?.salePoints ?? null;
    this.logger.log(
      `扫码积分：productId=${result.productId ?? '-'} 倍率来源=${computed?.basis ?? 'fallback中台数额'} 购买=${buyPoints} 销售=${salePoints ?? '-'}（中台返回 ${result.points} 存档对账）`,
    );

    await this.prisma.$transaction(async (tx) => {
      await this.points.earn(tx, {
        userId: ledger.userId,
        delta: buyPoints,
        reason: '扫码验真领取',
        reasonCode: 'ITEMCODE_CLAIM',
        idempotencyKey: `ITEMCODE_CLAIM:${result.claimId}`,
        metadata: { claimId: result.claimId, soldAt: result.soldAt },
      });
      await tx.itemcodeClaimLedger.update({
        where: { id: ledger.id },
        data: {
          status: 'POSTED',
          claimId: result.claimId,
          points: buyPoints,
          sourcePoints: result.points,
          salePoints,
          brandId: result.brandId,
          expertBonus: (result.expertBonus as Prisma.InputJsonValue) ?? Prisma.JsonNull,
          postedAt: new Date(),
          lastError: null,
        },
      });
    });

    // 事件 best-effort（EventService 永不抛出）；dedupeKey 按 claimId 幂等
    void this.events.emit({
      type: 'identity.code_verified',
      source: 'miniapp',
      userId: ledger.userId,
      dedupeKey: `code-verified:${result.claimId}`,
      payload: { claimId: result.claimId, code: ledger.code, points: buyPoints },
    });

    // G4 扫码绑店钩子 + 响应绑定视图（best-effort：任何失败只 warn，绝不阻断领取主流程）
    let binding: ClaimOutcomeBinding | undefined;
    try {
      binding = await this.resolveClaimBinding(ledger, result);
    } catch (e) {
      this.logger.warn(
        `领取响应绑定视图构建失败（降级省略 binding）: 流水 ${ledger.id} ${
          e instanceof Error ? e.message : e
        }`,
      );
    }
    return { status: 'POSTED', points: buyPoints, binding };
  }

  /**
   * G4 扫码绑店（best-effort）+ 领取响应的绑定视图：
   * - 契约锚点：currentDealerId（货所在 mono dealer_dealer.id）→ Store.externalId 唯一映射；
   *   仅 isInStore=true（货已进店）才绑；查无门店/停用/已删静默跳过；
   * - ensureStoreSlot 同语义（source=ITEMCODE_SCAN，不覆盖已有门店）；
   * - 绑定发生（created||filled）时回填流水审计列 storeExternalId+storeId（G6）；
   * - store_bound 事件由 ensureStoreSlot 补发（dedupeKey=bindingId）。
   * 最后读一次当前 ACTIVE 绑定，作为响应 binding 视图（W3 判断「有店无美容师 → 引导」）。
   */
  private async resolveClaimBinding(
    ledger: { id: string; userId: string; code: string },
    result: ClaimResult,
  ): Promise<ClaimOutcomeBinding> {
    let changed = false;
    if (result.currentDealerId != null && result.isInStore) {
      try {
        const store = await this.prisma.store.findUnique({
          where: { externalId: result.currentDealerId },
          select: {
            id: true,
            name: true,
            status: true,
            deletedAt: true,
            dealer: { select: { externalId: true } },
          },
        });
        if (store && store.status === 'ACTIVE' && !store.deletedAt) {
          const slot = await this.channelBinding.ensureStoreSlot(this.prisma, {
            userId: ledger.userId,
            storeId: store.id,
            dealerExternalId: store.dealer?.externalId ?? null,
            source: 'ITEMCODE_SCAN',
          });
          changed = slot.created || slot.filled;
          if (changed) {
            await this.prisma.itemcodeClaimLedger.update({
              where: { id: ledger.id },
              data: { storeExternalId: result.currentDealerId, storeId: slot.storeId },
            });
            this.logger.log(
              `扫码绑店: user=${ledger.userId} store=${store.id}（流水 ${ledger.id}）`,
            );
          }
        } else {
          this.logger.log(
            `扫码绑店跳过: currentDealerId=${result.currentDealerId} 无对应可用门店（流水 ${ledger.id}）`,
          );
        }
      } catch (e) {
        // 绑店失败不影响领取（积分已入账）；warn 留痕
        this.logger.warn(
          `扫码绑店失败（跳过）: 流水 ${ledger.id} ${e instanceof Error ? e.message : e}`,
        );
      }
    }

    const active = await this.prisma.channelBinding.findFirst({
      where: { userId: ledger.userId, status: 'ACTIVE' },
      select: { storeId: true, storeStaffId: true, store: { select: { name: true } } },
    });
    return {
      changed,
      storeId: active?.storeId ?? null,
      storeName: active?.store?.name ?? null,
      storeStaffId: active?.storeStaffId ?? null,
    };
  }

  /** 流水行 → 统一出参（POSTED 附带绑定视图：changed 取流水审计列，门店信息取当前 ACTIVE） */
  private async outcomeOf(row: {
    userId: string;
    status: string;
    claimRequestId: string;
    points: number | null;
    lastError: string | null;
    storeId: string | null;
  }): Promise<ClaimOutcome> {
    if (row.status === 'POSTED') {
      let binding: ClaimOutcomeBinding | undefined;
      try {
        const active = await this.prisma.channelBinding.findFirst({
          where: { userId: row.userId, status: 'ACTIVE' },
          select: { storeId: true, storeStaffId: true, store: { select: { name: true } } },
        });
        binding = {
          changed: row.storeId != null,
          storeId: active?.storeId ?? null,
          storeName: active?.store?.name ?? null,
          storeStaffId: active?.storeStaffId ?? null,
        };
      } catch (e) {
        this.logger.warn(
          `领取结果绑定视图构建失败（降级省略）: 流水查询 claimRequestId=${row.claimRequestId} ${
            e instanceof Error ? e.message : e
          }`,
        );
      }
      return {
        status: 'POSTED',
        claimRequestId: row.claimRequestId,
        points: row.points ?? 0,
        binding,
      };
    }
    if (row.status === 'FAILED') {
      const reason = (row.lastError ?? '').split(':')[0].trim() || 'UNKNOWN';
      return { status: 'FAILED', claimRequestId: row.claimRequestId, reason };
    }
    return { status: 'PENDING', claimRequestId: row.claimRequestId };
  }

  /** 用户按 claimRequestId 轮询领取结果（响应为 PENDING 时的「稍后到账」页轮询） */
  async getClaimOutcome(userId: string, claimRequestId: string): Promise<ClaimOutcome> {
    const row = await this.prisma.itemcodeClaimLedger.findFirst({
      where: { userId, claimRequestId },
    });
    if (!row) throw new NotFoundException('领取记录不存在');
    return this.outcomeOf(row);
  }

  // ============================================
  // 补发任务：PENDING 流水的核销确认与入账
  // ============================================

  /**
   * 补发一轮（定时任务调用）：查核销 → 已核销则补入账；查无此请求则重发核销
   * （同 claimRequestId，中台幂等保证不会重复核销）。
   * 补发路径只保顾客积分入账：expertBonus 凭证 claim.get 契约不含，留空，
   * 待每日对账（A-P1 后续挂账）补齐。
   */
  async reconcilePending(now = new Date()): Promise<number> {
    if (!this.client.isEnabled()) return 0;

    const rows = await this.prisma.itemcodeClaimLedger.findMany({
      where: {
        status: 'PENDING',
        attemptCount: { lt: MAX_RECONCILE_ATTEMPTS },
        updatedAt: { lt: new Date(now.getTime() - PENDING_RETRY_AFTER_MS) },
      },
      orderBy: { createdAt: 'asc' },
      take: RECONCILE_BATCH,
    });

    let posted = 0;
    for (const row of rows) {
      try {
        const status = await this.client.claimGet({ claimRequestId: row.claimRequestId });
        if (status.status === 'CLAIMED') {
          await this.postClaim(
            { id: row.id, userId: row.userId, code: row.code },
            {
              claimId: status.claimId,
              brandId: 0,
              points: status.points,
              productId: status.productId,
              soldAt: status.claimedAt,
              expertBonus: null,
              // claim.get 契约无门店锚点（绑店只发生在同步领取时点）
              currentDealerId: null,
              isInStore: false,
            },
            { checkBrand: false },
          );
          posted++;
        } else {
          // 中台已撤销（领取后立即退货的窄窗口）——从未入账，直接终态不扣分
          await this.prisma.itemcodeClaimLedger.update({
            where: { id: row.id },
            data: {
              status: 'REVOKED',
              claimId: status.claimId,
              revokedAt: new Date(),
              revokeReason: status.revokeReason ?? '中台撤销（未入账）',
            },
          });
        }
      } catch (e) {
        if (e instanceof ItemcodeApiError && e.code === 'NOT_FOUND') {
          // 核销请求从未到达中台（响应前断链）——重发（同 claimRequestId，幂等安全）
          try {
            const result = await this.client.codeClaim({
              code: row.code,
              claimRequestId: row.claimRequestId,
              memberRef: row.userId,
              phone: row.phone,
            });
            await this.postClaim({ id: row.id, userId: row.userId, code: row.code }, result, {
              checkBrand: true,
            });
            posted++;
          } catch (retryError) {
            await this.markAttempt(row.id, retryError);
          }
          continue;
        }
        await this.markAttempt(row.id, e);
      }
    }
    if (rows.length > 0) {
      this.logger.log(`补发任务处理 ${rows.length} 条 PENDING，本轮入账 ${posted} 条`);
    }
    return posted;
  }

  private async markAttempt(ledgerId: string, e: unknown): Promise<void> {
    await this.prisma.itemcodeClaimLedger.update({
      where: { id: ledgerId },
      data: {
        attemptCount: { increment: 1 },
        lastError: e instanceof Error ? e.message : String(e),
      },
    });
  }

  // ============================================
  // 退货撤销收件（签名入站端点调用，eventId 幂等）
  // ============================================

  /**
   * 处理撤销通知：收件箱幂等落库 → 已入账的扣回 / 未入账的直接终态。
   * unmatched 表示本地无对应流水（终态错误，落收件箱 FAILED，调用方返回
   * 200 不让中台无限重试）。
   */
  async handleClaimRevokedEvent(event: ClaimRevokedEvent): Promise<RevokeResult> {
    const inbox = await this.prisma.itemcodeInboxEvent.findUnique({
      where: { eventId: event.eventId },
    });
    if (inbox) return 'duplicate';

    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.itemcodeInboxEvent.create({
          data: {
            eventId: event.eventId,
            type: 'itemcode.claim.revoked',
            payload: event as unknown as Prisma.InputJsonValue,
          },
        });

        const ledger = await tx.itemcodeClaimLedger.findUnique({
          where: { claimId: event.claimId },
        });
        if (!ledger) {
          await tx.itemcodeInboxEvent.update({
            where: { eventId: event.eventId },
            data: {
              status: 'FAILED',
              processError: `找不到 claimId=${event.claimId} 的核销流水（非本渠道领取或数据缺失）`,
              processedAt: new Date(),
            },
          });
          return 'unmatched' as const;
        }

        if (ledger.status === 'POSTED' && ledger.points != null && ledger.points > 0) {
          // 已入账 → 扣回（N6：允许负余额；幂等键 = 撤销事件 id）
          await this.points.revokeDeduct(tx, {
            userId: ledger.userId,
            amount: ledger.points,
            reason: `扫码积分撤销（${event.revokeReason ?? event.claimId}）`,
            idempotencyKey: `ITEMCODE_CLAIM_REVOKED:${event.eventId}`,
            metadata: { claimId: event.claimId, eventId: event.eventId },
          });
        }
        await tx.itemcodeClaimLedger.update({
          where: { id: ledger.id },
          data: {
            status: 'REVOKED',
            revokedAt: new Date(),
            revokeReason: event.revokeReason ?? '中台退货撤销',
          },
        });
        await tx.itemcodeInboxEvent.update({
          where: { eventId: event.eventId },
          data: { status: 'PROCESSED', processedAt: new Date() },
        });
        return 'processed' as const;
      });
    } catch (e) {
      // 并发竞态下收件箱唯一冲突（另一请求正在处理同一事件）→ 按重复处理返回
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return 'duplicate';
      }
      throw e;
    }
  }
}
