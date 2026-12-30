import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import {
  STORE_VISIT_CODE_SECRET_KEY,
  sanitizeCustomerName,
  verifyStoreVisitToken,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { BusinessException, ForbiddenBusinessException } from '../../../core/exceptions';
import { SettingsService } from '../../settings/settings.service';
import { EventService } from '../../event/services/event.service';
import type { StaffIdentity } from '../staff.tokens';
import {
  SettlementService,
  type RecordOrderLedgerResult,
} from '../../settlement/services/settlement.service';
import type { ProfitSharingLedgerNotifyInput } from '../../notify/profit-sharing-notify.service';

export const STAFF_STORE_VISIT_ERRORS = {
  CODE_INVALID: 'STAFF_STORE_VISIT_CODE_INVALID',
  ORDER_NOT_FOUND: 'STAFF_STORE_VISIT_ORDER_NOT_FOUND',
  NOT_STORE_VISIT: 'STAFF_STORE_VISIT_NOT_STORE_VISIT',
  INVALID_STATUS: 'STAFF_STORE_VISIT_INVALID_STATUS',
  COUPON_INVALID: 'STAFF_STORE_VISIT_COUPON_INVALID',
  OUT_OF_SCOPE: 'STAFF_STORE_VISIT_OUT_OF_SCOPE',
  NO_STORE_BINDING: 'STAFF_STORE_VISIT_NO_STORE_BINDING',
  SECRET_MISSING: 'STAFF_STORE_VISIT_SECRET_MISSING',
} as const;

type FulfillScope =
  | { kind: 'ANY' }
  | { kind: 'DEALER'; dealerId: number }
  | { kind: 'STORE'; storeId: string; storeStaffId: string };

interface StoreVisitOrderRow {
  id: string;
  orderNo: string;
  userId: string | null;
  status: string;
  fulfillType: string;
  storeId: string | null;
  expireAt: Date | null;
  originalAmountFen: number | null;
  discountFen: number | null;
  store: {
    id: string;
    name: string;
    address: string | null;
    dealer: { externalId: number | null } | null;
  } | null;
  user: { nickname: string | null; username: string | null } | null;
  product: { name: string } | null;
  discountCoupon: {
    id: string;
    status: string;
    expireAt: Date;
    template: { name: string; storeSettlementFen: number; displayPriceFen: number };
  } | null;
  settlementRecord: { id: string; amountFen: number; status: string } | null;
}

const ORDER_INCLUDE = {
  store: {
    select: {
      id: true,
      name: true,
      address: true,
      dealer: { select: { externalId: true } },
    },
  },
  user: { select: { nickname: true, username: true } },
  product: { select: { name: true } },
  discountCoupon: {
    select: {
      id: true,
      status: true,
      expireAt: true,
      template: { select: { name: true, storeSettlementFen: true, displayPriceFen: true } },
    },
  },
  settlementRecord: { select: { id: true, amountFen: true, status: true } },
} satisfies Prisma.OrderInclude;

/**
 * 员工端到店券核销（A-P3 / C2，方案 §五「员工端」）。
 *
 * - by-code：验 HMAC 券码 → 订单摘要（项目名/顾客昵称/门店/券状态）
 * - fulfill：StaffJwtGuard 会话 + 门店范围校验（STORE/SELF=本店；DEALER=辖区；HQ=全部）
 *   → 订单 PAID→COMPLETED（CAS）+ 券 REDEEMED + 应结凭证（orderId 唯一）→ 发事件。
 * 幂等：已 COMPLETED 的重复核销返回同一结果，不再写凭证/事件。
 * 这是本轮唯一的高权限写点：zod 入参（controller）+ 范围校验 + 状态机幂等三件套。
 */
@Injectable()
export class StaffStoreVisitService {
  private readonly logger = new Logger(StaffStoreVisitService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventService: EventService,
    private readonly settings: SettingsService,
    @Optional() private readonly settlement?: SettlementService,
  ) {}

  /** 扫码解析订单摘要 */
  async getByCode(staff: StaffIdentity, token: string) {
    const secret = this.requireSecret();
    const orderNo = await verifyStoreVisitToken(secret, token);
    if (!orderNo) {
      throw new BusinessException({
        message: '券码无效或已被篡改',
        errorCode: STAFF_STORE_VISIT_ERRORS.CODE_INVALID,
      });
    }

    const order = (await this.prisma.order.findFirst({
      where: { orderNo, source: 'STORE_COUPON' },
      include: ORDER_INCLUDE,
    })) as StoreVisitOrderRow | null;
    if (!order) {
      throw new BusinessException({
        message: '到店单不存在',
        errorCode: STAFF_STORE_VISIT_ERRORS.ORDER_NOT_FOUND,
        statusCode: 404,
      });
    }

    const scope = await this.resolveScope(staff);
    this.assertInScope(order, scope);

    return { ...this.toSummary(order), token };
  }

  /** 核销（幂等） */
  async fulfill(staff: StaffIdentity, orderId: string) {
    const order = (await this.prisma.order.findUnique({
      where: { id: orderId },
      include: ORDER_INCLUDE,
    })) as StoreVisitOrderRow | null;
    if (!order) {
      throw new BusinessException({
        message: '到店单不存在',
        errorCode: STAFF_STORE_VISIT_ERRORS.ORDER_NOT_FOUND,
        statusCode: 404,
      });
    }
    if (order.fulfillType !== 'STORE_VISIT') {
      throw new BusinessException({
        message: '该订单不是到店核销单',
        errorCode: STAFF_STORE_VISIT_ERRORS.NOT_STORE_VISIT,
      });
    }

    // 范围校验先于幂等返回：越权员工不得借重复核销读取他人订单
    const scope = await this.resolveScope(staff);
    this.assertInScope(order, scope);

    if (order.status === 'COMPLETED') {
      return this.buildFulfillResult(order, order.settlementRecord, true);
    }
    if (order.status !== 'PAID') {
      throw new BusinessException({
        message: `订单状态为 ${order.status}，无法核销`,
        errorCode: STAFF_STORE_VISIT_ERRORS.INVALID_STATUS,
      });
    }
    if (!order.discountCoupon || order.discountCoupon.status !== 'ISSUED') {
      throw new BusinessException({
        message: '券状态异常（已核销或已过期），无法重复核销',
        errorCode: STAFF_STORE_VISIT_ERRORS.COUPON_INVALID,
      });
    }
    if (!order.storeId) {
      throw new BusinessException({
        message: '到店单缺少门店归属',
        errorCode: STAFF_STORE_VISIT_ERRORS.ORDER_NOT_FOUND,
      });
    }

    const storeStaffId =
      scope.kind === 'STORE'
        ? scope.storeStaffId
        : ((await this.lookupStoreStaff(staff.staffExtId))?.id ?? null);
    const coupon = order.discountCoupon;
    const completedAt = new Date();

    let settlement: { id: string; amountFen: number; status: string } | null;
    let ledgerResult: RecordOrderLedgerResult | undefined;
    let transitioned = false;
    try {
      settlement = await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const cas = await tx.order.updateMany({
          where: {
            id: order.id,
            source: 'STORE_COUPON',
            status: 'PAID',
            fulfillType: 'STORE_VISIT',
          },
          data: { status: 'COMPLETED', confirmedAt: completedAt },
        });
        if (cas.count === 0) {
          // 并发核销：另一请求已完成 → 幂等返回（凭证由其写入）
          const fresh = await tx.order.findUnique({
            where: { id: order.id },
            select: { status: true },
          });
          if (fresh?.status === 'COMPLETED') return null;
          throw new BusinessException({
            message: '订单状态已变化，无法核销',
            errorCode: STAFF_STORE_VISIT_ERRORS.INVALID_STATUS,
          });
        }
        transitioned = true;

        await tx.coupon.updateMany({
          where: { id: coupon.id, status: 'ISSUED' },
          data: { status: 'REDEEMED', redeemedAt: completedAt },
        });
        const redeemed = await tx.coupon.findUnique({
          where: { id: coupon.id },
          select: { status: true },
        });
        if (redeemed?.status !== 'REDEEMED') {
          throw new BusinessException({
            message: '券状态异常（已过期或已核销），无法核销',
            errorCode: STAFF_STORE_VISIT_ERRORS.COUPON_INVALID,
          });
        }

        // orderId 唯一：并发/重放只会落一条凭证（应结入账闸门）
        const record = await tx.storeSettlementRecord.upsert({
          where: { orderId: order.id },
          create: {
            orderId: order.id,
            storeId: order.storeId!,
            storeStaffId,
            couponId: coupon.id,
            amountFen: coupon.template.storeSettlementFen,
            source: 'STORE_COUPON_FULFILL',
            status: 'PENDING',
          },
          update: {},
          select: { id: true, amountFen: true, status: true },
        });
        // 到店券只结门店：核销同事务幂等落分账流水；失败降级由补记兜底，不回滚核销
        if (this.settlement) {
          try {
            ledgerResult = await this.settlement.recordForOrderInTx(tx, order.id);
            if (ledgerResult && !ledgerResult.recorded && ledgerResult.reason === 'CAP_EXCEEDED') {
              this.logger.warn(
                `到店券核销分账记账拒绝（超上限）order=${order.orderNo}: ${ledgerResult.error?.message ?? ''}`,
              );
            }
          } catch (err) {
            this.logger.warn(
              `到店券核销分账记账失败（不阻塞核销，留待补记）order=${order.orderNo}: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
          }
        }
        return record;
      });
    } catch (err) {
      if (err instanceof BusinessException) throw err;
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new BusinessException({
          message: '核销状态已变化，请刷新后重试',
          errorCode: STAFF_STORE_VISIT_ERRORS.INVALID_STATUS,
        });
      }
      throw err;
    }

    // 记账流水新建成功后才通知（事务外发，异常不影响核销）
    if (ledgerResult?.recorded && ledgerResult.ledger) {
      try {
        await this.settlement?.notifyLedgerRecordedSafe?.(
          ledgerResult.ledger as unknown as ProfitSharingLedgerNotifyInput,
        );
      } catch (err) {
        this.logger.warn(
          `到店券核销分账通知触发失败（不影响核销）order=${order.orderNo}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    if (!settlement) {
      const fresh = (await this.prisma.order.findUnique({
        where: { id: order.id },
        include: ORDER_INCLUDE,
      })) as StoreVisitOrderRow;
      return this.buildFulfillResult(fresh, fresh.settlementRecord, true);
    }

    this.logger.log(
      `到店券核销: order=${order.orderNo} coupon=${coupon.id} store=${order.storeId} staff=${staff.staffExtId}`,
    );
    if (transitioned) {
      await this.eventService.emit({
        type: 'order.store_visit_fulfilled',
        userId: order.userId ?? undefined,
        dedupeKey: `order-store-visit-fulfilled:${order.id}`,
        payload: {
          orderId: order.id,
          orderNo: order.orderNo,
          couponId: coupon.id,
          storeId: order.storeId,
          storeStaffId: storeStaffId ?? undefined,
          settlementId: settlement.id,
          amountFen: settlement.amountFen,
          fulfilledByStaffExtId: staff.staffExtId,
          fulfilledAt: completedAt.toISOString(),
        },
      });
    }

    return this.buildFulfillResult(order, settlement, !transitioned);
  }

  /** 订单摘要（小程序/员工端共用字段；customerNickname 不泄手机号） */
  private toSummary(order: StoreVisitOrderRow) {
    return {
      orderId: order.id,
      orderNo: order.orderNo,
      orderStatus: order.status,
      couponStatus: order.discountCoupon?.status ?? null,
      couponId: order.discountCoupon?.id ?? null,
      productName: order.product?.name ?? order.discountCoupon?.template.name ?? null,
      customerNickname:
        sanitizeCustomerName(order.user?.nickname) ??
        sanitizeCustomerName(order.user?.username) ??
        '顾客',
      store: order.store ? { id: order.store.id, name: order.store.name } : null,
      originalAmountFen: order.originalAmountFen,
      discountFen: order.discountFen,
      expireAt: order.expireAt?.toISOString() ?? null,
      canFulfill:
        order.status === 'PAID' && order.discountCoupon?.status === 'ISSUED' && !!order.storeId,
    };
  }

  private buildFulfillResult(
    order: StoreVisitOrderRow,
    settlement: { id: string; amountFen: number; status: string } | null,
    idempotent: boolean,
  ) {
    return {
      ...this.toSummary(order),
      orderStatus: 'COMPLETED' as const,
      couponStatus: 'REDEEMED' as const,
      settlement: settlement
        ? { id: settlement.id, amountFen: settlement.amountFen, status: settlement.status }
        : null,
      idempotent,
    };
  }

  /**
   * 核销范围解析（照员工会话 tier 口径）：
   * HQ = 全部；DEALER = 本经销商辖区；STORE/SELF = 本人所在门店。
   * 门店范围依赖 StoreStaff ↔ 员工票 staffExtId 的配对。
   */
  private async resolveScope(staff: StaffIdentity): Promise<FulfillScope> {
    if (staff.scope === 'HQ') return { kind: 'ANY' };
    if (staff.scope === 'DEALER') return { kind: 'DEALER', dealerId: staff.dealerId };

    const storeStaff = await this.lookupStoreStaff(staff.staffExtId);
    if (!storeStaff?.storeId || !storeStaff.isActive) {
      throw new ForbiddenBusinessException(
        '当前账号未关联门店美容师档案，无法核销到店券',
        STAFF_STORE_VISIT_ERRORS.NO_STORE_BINDING,
      );
    }
    return { kind: 'STORE', storeId: storeStaff.storeId, storeStaffId: storeStaff.id };
  }

  private assertInScope(order: StoreVisitOrderRow, scope: FulfillScope): void {
    if (scope.kind === 'ANY') return;
    if (scope.kind === 'DEALER') {
      if (order.store?.dealer?.externalId !== scope.dealerId) {
        throw new ForbiddenBusinessException(
          '该订单不属于所辖经销商门店',
          STAFF_STORE_VISIT_ERRORS.OUT_OF_SCOPE,
        );
      }
      return;
    }
    if (!order.storeId || order.storeId !== scope.storeId) {
      throw new ForbiddenBusinessException(
        '该订单不属于本门店，无法核销',
        STAFF_STORE_VISIT_ERRORS.OUT_OF_SCOPE,
      );
    }
  }

  private async lookupStoreStaff(staffExtId: number) {
    return this.prisma.storeStaff.findUnique({
      where: { externalId: staffExtId },
      select: { id: true, storeId: true, isActive: true },
    });
  }

  private requireSecret(): string {
    const secret = this.settings.get(STORE_VISIT_CODE_SECRET_KEY);
    if (!secret) {
      throw new BusinessException({
        message: '到店券码密钥未配置，请联系管理员',
        errorCode: STAFF_STORE_VISIT_ERRORS.SECRET_MISSING,
        statusCode: 503,
      });
    }
    return secret;
  }
}
