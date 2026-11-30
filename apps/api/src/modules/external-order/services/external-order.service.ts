import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { BusinessException } from '../../../core/exceptions/business.exception';
import { ErrorCodes } from '../../../core/exceptions/error-codes';
import { PointsService, POINTS_EARN_RATE_KEY } from '../../points/services/points.service';
import { CustomerProfileService } from '../../customer-profile/services/customer-profile.service';
import { SettingsService } from '../../settings/settings.service';
import { EventService } from '../../event/services/event.service';
import { parseDouyinOrders } from './douyin-order-parser';
import type { ExternalOrderImportReport } from '@meiliclub/shared';

/** 退款/关闭状态行不落库（白名单语义 = 有效消费）。
 * 「退款」宽匹配覆盖抖店各报表口径：订单报表「退款成功」、联盟报表「订单退货退款」、售后「仅退款」 */
const INVALID_STATUS_PATTERNS = ['退款', '交易关闭', '已关闭', '已取消'];

/** 状态文本是否无效 */
function isInvalidStatus(statusText?: string): boolean {
  if (!statusText) return false;
  return INVALID_STATUS_PATTERNS.some((p) => statusText.includes(p));
}

/**
 * 公域订单（ExternalOrder）：抖店导出 Excel 导入白名单 + 小程序订单号核销领积分。
 * 幂等三层：导入唯一键 (platform, externalOrderNo)；核销条件 updateMany 抢占；
 * 积分流水 idempotencyKey = EXTERNAL_ORDER_REDEEM:${行id} 唯一。
 */
@Injectable()
export class ExternalOrderService {
  private readonly logger = new Logger(ExternalOrderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly pointsService: PointsService,
    private readonly customerProfileService: CustomerProfileService,
    private readonly eventService: EventService,
  ) {}

  // ─── 导入（admin）────────────────────────────────────────────

  /**
   * 导入抖店订单 Excel（直接导入，无预览暂存）。
   * 逐行 upsert：已存在且已核销 → duplicateSkipped（不覆盖核销态）；
   * 已存在且未核销 → 更新可变字段（重复导入同一报表幂等）。
   */
  async importDouyinOrders(buffer: Buffer, adminId?: string): Promise<ExternalOrderImportReport> {
    const { rows, failed, fatal } = await parseDouyinOrders(buffer);
    if (fatal) {
      throw new BusinessException({
        message: fatal,
        errorCode: ErrorCodes.EXTERNAL_ORDER_IMPORT_FAILED,
      });
    }

    const importBatchNo = `DY${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}${randomBytes(2).toString('hex').toUpperCase()}`;

    let created = 0;
    let duplicateSkipped = 0;
    let invalidSkipped = 0;
    let phoneMaskedCount = 0;

    for (const row of rows) {
      if (isInvalidStatus(row.statusText)) {
        invalidSkipped += 1;
        continue;
      }
      // 0 元行为赠品/征集权益（抖店订单报表常见「买家秀征集」行），核销 0 积分，不落库
      if (row.paidAmountFen === 0) {
        invalidSkipped += 1;
        continue;
      }
      if (row.phoneMasked) phoneMaskedCount += 1;

      const existing = await this.prisma.externalOrder.findUnique({
        where: {
          platform_externalOrderNo: { platform: 'DOUYIN', externalOrderNo: row.externalOrderNo },
        },
        select: { id: true, status: true },
      });

      const data = {
        parentExternalOrderNo: row.parentOrderNo,
        buyerPhone: row.buyerPhone,
        phoneMasked: row.phoneMasked,
        buyerNickname: row.buyerNickname,
        skuCode: row.skuCode,
        skuName: row.skuName,
        quantity: row.quantity,
        paidAmountFen: row.paidAmountFen,
        orderedAt: row.orderedAt,
        metadata: { raw: row.raw } as Prisma.InputJsonValue,
      };

      if (!existing) {
        await this.prisma.externalOrder.create({
          data: {
            platform: 'DOUYIN',
            externalOrderNo: row.externalOrderNo,
            importedById: adminId,
            importBatchNo,
            ...data,
          },
        });
        created += 1;
      } else if (existing.status === 'PENDING') {
        await this.prisma.externalOrder.update({ where: { id: existing.id }, data });
      } else {
        duplicateSkipped += 1;
      }
    }

    this.logger.log(
      `抖店订单导入: batch=${importBatchNo} 总行=${rows.length} 新增=${created} 重复=${duplicateSkipped} 无效=${invalidSkipped} 失败=${failed.length}`,
    );

    return {
      totalRows: rows.length,
      created,
      duplicateSkipped,
      invalidSkipped,
      phoneMaskedCount,
      failed,
    };
  }

  // ─── 核销（小程序，订单号路径）──────────────────────────────

  /**
   * 按父订单号核销：抖音 App 订单详情复制的单号。
   * 同父单多行（商品维度导出）一起抢占入账；行级条件更新防并发重复。
   */
  async redeemByOrderNo(userId: string, parentOrderNo: string, channel?: string) {
    const no = parentOrderNo.trim();
    if (!/^\d{6,64}$/.test(no)) {
      throw new BadRequestException('订单号格式不正确');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const pending = await tx.externalOrder.findMany({
        where: { platform: 'DOUYIN', parentExternalOrderNo: no, status: 'PENDING' },
        orderBy: { id: 'asc' },
      });

      if (pending.length === 0) {
        const redeemedExists = await tx.externalOrder.findFirst({
          where: { platform: 'DOUYIN', parentExternalOrderNo: no, status: 'REDEEMED' },
          select: { id: true },
        });
        throw redeemedExists
          ? new BusinessException({
              message: '该订单已核销过积分',
              errorCode: ErrorCodes.EXTERNAL_ORDER_ALREADY_REDEEMED,
            })
          : new BusinessException({
              message: '未找到该订单，请确认订单号或联系商家导入',
              errorCode: ErrorCodes.EXTERNAL_ORDER_NOT_FOUND,
            });
      }

      const rate = Number(this.settings.get(POINTS_EARN_RATE_KEY) ?? 1) || 1;
      const orders: {
        externalOrderNo: string;
        skuName?: string | null;
        paidAmountFen: number;
        pointsAwarded: number;
      }[] = [];
      const claimedRows: {
        id: string;
        externalOrderNo: string;
        skuName: string | null;
        paidAmountFen: number;
      }[] = [];

      for (const row of pending) {
        const delta = Math.floor((row.paidAmountFen / 100) * rate);
        // 条件抢占：count=0 即并发被抢，跳过（不中断，剩余行继续）
        const claim = await tx.externalOrder.updateMany({
          where: { id: row.id, status: 'PENDING' },
          data: {
            status: 'REDEEMED',
            redeemedByUserId: userId,
            redeemedAt: new Date(),
            redeemMethod: 'ORDER_NO',
            pointsAwarded: delta,
          },
        });
        if (claim.count === 0) continue;

        if (delta > 0) {
          await this.pointsService.earn(tx, {
            userId,
            delta,
            reason: '抖音订单核销',
            reasonCode: 'EXTERNAL_ORDER_REDEEM',
            idempotencyKey: `EXTERNAL_ORDER_REDEEM:${row.id}`,
            metadata: {
              platform: 'DOUYIN',
              externalOrderNo: row.externalOrderNo,
              parentOrderNo: no,
            },
          });
        }
        claimedRows.push({
          id: row.id,
          externalOrderNo: row.externalOrderNo,
          skuName: row.skuName,
          paidAmountFen: row.paidAmountFen,
        });
        orders.push({
          externalOrderNo: row.externalOrderNo,
          skuName: row.skuName,
          paidAmountFen: row.paidAmountFen,
          pointsAwarded: delta,
        });
      }

      if (claimedRows.length === 0) {
        throw new BusinessException({
          message: '该订单已核销过积分',
          errorCode: ErrorCodes.EXTERNAL_ORDER_ALREADY_REDEEMED,
        });
      }

      const pointsAwarded = orders.reduce((sum, o) => sum + o.pointsAwarded, 0);
      return {
        rows: claimedRows,
        result: { matchedCount: claimedRows.length, pointsAwarded, orders },
      };
    });

    // OneID 归并 + 公域属性 + 画像（fire-and-forget，失败不阻断核销）
    void this.linkContactAndProfile(userId, result.rows, channel).catch((err: Error) =>
      this.logger.warn(`公域订单归并失败 user=${userId}: ${err?.message}`),
    );

    // 统一事件流打点（emit best-effort 永不抛；dedupeKey 防企微式重放/重试双计）
    void this.eventService.emit({
      type: 'trade.external_order_redeemed',
      userId,
      dedupeKey: `external-redeem:${no}`,
      payload: {
        parentOrderNo: no,
        platform: 'DOUYIN',
        pointsAwarded: result.result.pointsAwarded,
        rows: result.rows.slice(0, 20).map((row) => ({
          externalOrderId: row.id,
          externalOrderNo: row.externalOrderNo,
        })),
      },
    });

    this.logger.log(
      `公域订单核销: user=${userId} parentNo=${no} 行数=${result.result.matchedCount} 积分=${result.result.pointsAwarded}`,
    );
    return result.result;
  }

  // ─── 查询（小程序）──────────────────────────────────────────

  /** 我的已核销公域订单（行粒度，前端按父单聚合展示） */
  async listMine(userId: string, page = 1, limit = 10) {
    const where = { redeemedByUserId: userId };
    const [total, rows] = await Promise.all([
      this.prisma.externalOrder.count({ where }),
      this.prisma.externalOrder.findMany({
        where,
        orderBy: { redeemedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          parentExternalOrderNo: true,
          skuName: true,
          skuCode: true,
          quantity: true,
          paidAmountFen: true,
          pointsAwarded: true,
          redeemedAt: true,
        },
      }),
    ]);
    return { total, page, limit, rows };
  }

  /**
   * 核销后置（事务外）：OneID 仅空写反写 + Contact.metadata 公域属性 + 画像节流更新。
   * 参照 OrderService.markPaidByOrderNo 的 fire-and-forget 模式。
   */
  private async linkContactAndProfile(
    userId: string,
    rows: { id: string; externalOrderNo: string; skuName: string | null; paidAmountFen: number }[],
    channel?: string,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { unionid: true },
    });
    if (!user?.unionid) return;

    const contacts = await this.prisma.contact.findMany({
      where: { unionId: user.unionid },
      select: { id: true, metadata: true },
    });
    if (contacts.length === 0) return;

    const now = new Date();
    for (const contact of contacts) {
      // 仅空写（仿 coupon.redeem / mall.claimOrder）
      await this.prisma.contact.updateMany({
        where: { id: contact.id, userId: null },
        data: { userId },
      });

      // 公域属性挂 metadata.externalOrders 子键（不覆盖活码归因/画像锁定等既有键）
      const meta = (contact.metadata as Record<string, unknown> | null) ?? {};
      const prev =
        (meta.externalOrders as {
          count?: number;
          firstSkuCode?: string;
          channel?: string;
        } | null) ?? {};
      const next = {
        count: (prev.count ?? 0) + rows.length,
        firstSkuCode: prev.firstSkuCode ?? rows[0]?.skuName ?? undefined,
        // 首触渠道归因：首次核销时的物料渠道（带参小程序码 scene），后续核销不覆盖
        channel: prev.channel ?? channel,
        lastPaidAmountFen: rows.reduce((s, r) => s + r.paidAmountFen, 0),
        lastRedeemAt: now.toISOString(),
      };
      await this.prisma.contact.update({
        where: { id: contact.id },
        data: { metadata: { ...meta, externalOrders: next } },
      });
    }

    await this.customerProfileService.scheduleUpdate({
      contactId: contacts[0].id,
      userId,
      trigger: 'external_order_redeem',
    });
  }
}
