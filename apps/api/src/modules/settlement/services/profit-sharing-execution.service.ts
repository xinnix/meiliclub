import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { createHash } from 'crypto';
import {
  PROFIT_SHARING_AFTERSALE_DAYS_DEFAULT,
  PROFIT_SHARING_AFTERSALE_DAYS_KEY,
  PROFIT_SHARING_AUTO_EXECUTE_KEY,
  PROFIT_SHARING_BILL_ENABLED_KEY,
  PROFIT_SHARING_CAP_BPS_DEFAULT,
  PROFIT_SHARING_CAP_BPS_KEY,
  PROFIT_SHARING_ENABLED_KEY,
  PROFIT_SHARING_MAX_RETRY_DEFAULT,
  PROFIT_SHARING_MAX_RETRY_KEY,
  type CreateProfitSharingReturnInput,
  type ProfitSharingEngineStatus,
  type ProfitSharingOrderListQuery,
  type ProfitSharingReceiverSnapshot,
  type ProfitSharingReturnListQuery,
  type ProfitSharingBillListQuery,
} from '@meiliclub/shared';
import { NotFoundBusinessException, ValidationException } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import {
  WechatPayPartnerClient,
  WechatPayApiError,
} from '../../payment/services/wechat-pay-partner-client.service';
import {
  evaluateBrandProfitSharingResponse,
  evaluateBrandProfitSharingReturnResponse,
  type BrandProfitSharingResponse,
} from '../../payment/services/brand-profit-sharing.payload';
import {
  deriveLedgerShareStates,
  isLedgerFullySettled,
  loadItemsWithBatchesForLedgers,
  loadOrderStatusMapForLedgers,
} from './profit-sharing-batch.helpers';

/** 分账执行引擎错误码（供异常列表与日志定位） */
export const PROFIT_SHARING_EXEC_ERRORS = {
  ORDER_NOT_FOUND: 'PROFIT_SHARING_ORDER_NOT_FOUND',
  RETURN_NOT_FOUND: 'PROFIT_SHARING_RETURN_NOT_FOUND',
  BILL_NOT_FOUND: 'PROFIT_SHARING_BILL_NOT_FOUND',
  RECEIVER_MCHID_MISSING: 'RECEIVER_MCHID_MISSING',
  RECEIVER_NAME_MISSING: 'RECEIVER_NAME_MISSING',
  RECEIVER_IS_BRAND: 'RECEIVER_IS_BRAND',
  CONFIG_ERROR: 'CONFIG_ERROR',
  CAP_EXCEEDED: 'CAP_EXCEEDED',
  /** 记账流水含美容师份额：美容师走线下结算，不自动发起微信分账 */
  BEAUTICIAN_OFFLINE_SETTLEMENT: 'BEAUTICIAN_OFFLINE_SETTLEMENT',
  REQUEST_ERROR: 'REQUEST_ERROR',
  UNFREEZE_ERROR: 'UNFREEZE_ERROR',
  RETURN_ERROR: 'RETURN_ERROR',
} as const;

const BILL_TYPE_PROFIT_SHARING = 'PROFIT_SHARING';

function parseBoolean(raw: string | undefined): boolean {
  if (raw == null) return false;
  const v = String(raw).trim().toLowerCase();
  return v === 'true' || v === '1';
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw == null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.floor(n);
}

/** 北京时间 YYYY-MM-DD（账单日期以微信支付账单日口径按东八区切日） */
function formatBeijingDate(date: Date): string {
  return new Date(date.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 稳定分账单号：≤32 字符，仅 [0-9A-Za-z_-]，同一订单重试复用；解冻与分账使用不同前缀/单号 */
export function buildOutOrderNo(
  prefix: 'PS' | 'PU',
  order: { id: string; orderNo: string },
): string {
  const hash = createHash('sha1').update(order.id).digest('hex').slice(0, 6).toUpperCase();
  const base = String(order.orderNo || '')
    .replace(/[^0-9A-Za-z_-]/g, '')
    .slice(0, 23);
  return `${prefix}${base}-${hash}`.slice(0, 32);
}

/** 稳定分账回退单号：同订单同接收方同累计退款金额复用同一单号（幂等重试） */
export function buildOutReturnNo(
  profitSharingOrderId: string,
  receiverAccount: string,
  cumulativeRefundFen: number,
  salt = '',
): string {
  const hash = createHash('sha1')
    .update(`${profitSharingOrderId}:${receiverAccount}:${cumulativeRefundFen}:${salt}`)
    .digest('hex')
    .slice(0, 24)
    .toUpperCase();
  return `PR${hash}`;
}

type ReceiverSnapshot = ProfitSharingReceiverSnapshot;

/**
 * 订单收款方（分账出资方）特约商户号：优先 record.payeeSubMchid，
 * 存量记录/旧数据为空时回落 record.brandMchid（品牌收款现状语义）。
 */
export function resolvePayeeSubMchid(record: {
  payeeSubMchid?: string | null;
  brandMchid?: string | null;
}): string {
  const payee = record?.payeeSubMchid ? String(record.payeeSubMchid).trim() : '';
  if (payee) return payee;
  return record?.brandMchid ? String(record.brandMchid).trim() : '';
}

interface BillParseResult {
  parsed: boolean;
  detailCount: number;
  amountFen: number;
  error?: string;
}

/** 分账账单文本解析（官方账单为带反引号前缀的明细 + 汇总两段；格式不符/解析失败降级为 error，不抛出） */
export function parseProfitSharingBillText(text: string): BillParseResult {
  try {
    const lines = String(text || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length < 2)
      return { parsed: false, detailCount: 0, amountFen: 0, error: '账单内容为空' };

    const stripCell = (cell: string) =>
      cell
        .replace(/^[`'"]+/, '')
        .replace(/[`'"]+$/, '')
        .trim();
    const splitLine = (line: string) => line.split(',').map(stripCell);

    const headerIdx = lines.findIndex((l) => /金额|单号|分账/.test(l) && !/^[`']?\d/.test(l));
    if (headerIdx < 0) {
      return { parsed: false, detailCount: 0, amountFen: 0, error: '未识别到账单表头' };
    }
    const header = splitLine(lines[headerIdx]);
    const amountCol = header.findIndex((h) => h.includes('金额'));
    if (amountCol < 0) {
      return { parsed: false, detailCount: 0, amountFen: 0, error: '账单表头未找到金额列' };
    }

    let detailCount = 0;
    let amountYuan = 0;
    for (let i = headerIdx + 1; i < lines.length; i++) {
      const cells = splitLine(lines[i]);
      // 汇总段表头（第二段）或空行结束明细
      if (/金额/.test(lines[i]) && !/^[`']?\d/.test(lines[i])) break;
      if (cells.length <= amountCol) continue;
      const amount = Number(cells[amountCol].replace(/,/g, ''));
      if (!Number.isFinite(amount)) continue;
      detailCount += 1;
      amountYuan += amount;
    }
    return { parsed: true, detailCount, amountFen: Math.round(amountYuan * 100) };
  } catch (err) {
    return {
      parsed: false,
      detailCount: 0,
      amountFen: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'P2002'
  );
}

function errorCodeOf(err: unknown): string {
  if (err instanceof WechatPayApiError) return err.code || `HTTP_${err.status}`;
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code) return code;
  }
  return PROFIT_SHARING_EXEC_ERRORS.REQUEST_ERROR;
}

function errorMsgOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * 连锁品牌真实分账执行引擎（第 3 步批 3A；第 4 步批 4C 支持门店收款）。
 *
 * 红线：
 *   - 单一开关 PROFIT_SHARING_ENABLED（默认 false）同时门禁下单冻结与引擎执行；
 *     开启时必须 WX_PAY_MODE=partner，否则按未开启处理并告警；
 *   - 只调用连锁品牌分账 API（经 WechatPayPartnerClient）：brand_mchid = 品牌主商户号
 *     （WX_PAY_SUB_MCH_ID），sub_mchid = 订单收款方（Order.paySubMchid，回落 brandMchid）；
 *     finish=true 时 receivers 不得含出资方（门店收款出资方=门店，品牌收款出资方=品牌）；
 *   - ProfitSharingLedger 是金额唯一口径，本服务只按其金额请求分账/解冻/回退；
 *   - 先落本地状态再调微信，同一 outOrderNo/outReturnNo 幂等重试，单条失败不中断整轮扫描。
 */
@Injectable()
export class ProfitSharingExecutionService {
  private readonly logger = new Logger(ProfitSharingExecutionService.name);
  private lastGateWarnAt = 0;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Optional()
    @Inject(WechatPayPartnerClient)
    private readonly partnerClient?: WechatPayPartnerClient,
  ) {}

  // ============================================
  // 配置 / 门禁
  // ============================================

  isEnabled(): boolean {
    try {
      return parseBoolean(this.settings?.get?.(PROFIT_SHARING_ENABLED_KEY));
    } catch {
      return false;
    }
  }

  getWxPayMode(): string {
    try {
      return (this.settings?.get?.('WX_PAY_MODE') || 'direct').trim().toLowerCase();
    } catch {
      return 'direct';
    }
  }

  isPartnerMode(): boolean {
    return this.getWxPayMode() === 'partner';
  }

  /**
   * 连锁品牌分账开关（WX_PAY_BRAND_SHARING_ENABLED，默认 false = 普通服务商分账）：
   *   false → /v3/profitsharing/* 普通服务商分账 API 族；
   *   true  → /v3/brand/profitsharing/* 连锁品牌分账 API 族。
   */
  isBrandSharingEnabled(): boolean {
    try {
      return parseBoolean(this.settings?.get?.('WX_PAY_BRAND_SHARING_ENABLED'));
    } catch {
      return false;
    }
  }

  private getPayAppId(): string {
    try {
      return (this.settings?.get?.('WX_PAY_APP_ID') || '').trim();
    } catch {
      return '';
    }
  }

  /** 下单冻结与引擎执行共用门禁：开启且 partner 模式才生效；错配仅告警并按未开启处理 */
  isActive(): boolean {
    const enabled = this.isEnabled();
    if (!enabled) return false;
    if (!this.isPartnerMode()) {
      const now = Date.now();
      if (now - this.lastGateWarnAt > 60_000) {
        this.lastGateWarnAt = now;
        this.logger.warn(
          'PROFIT_SHARING_ENABLED=true 但 WX_PAY_MODE≠partner：按未开启处理（不传分账冻结标识、引擎空跑），请先切换服务商模式',
        );
      }
      return false;
    }
    return true;
  }

  getAfterSaleDays(): number {
    try {
      return parsePositiveInt(
        this.settings?.get?.(PROFIT_SHARING_AFTERSALE_DAYS_KEY),
        PROFIT_SHARING_AFTERSALE_DAYS_DEFAULT,
      );
    } catch {
      return PROFIT_SHARING_AFTERSALE_DAYS_DEFAULT;
    }
  }

  getMaxRetry(): number {
    try {
      return parsePositiveInt(
        this.settings?.get?.(PROFIT_SHARING_MAX_RETRY_KEY),
        PROFIT_SHARING_MAX_RETRY_DEFAULT,
      );
    } catch {
      return PROFIT_SHARING_MAX_RETRY_DEFAULT;
    }
  }

  getCapBps(): number {
    try {
      const raw = this.settings?.get?.(PROFIT_SHARING_CAP_BPS_KEY);
      if (raw == null || raw === '') return PROFIT_SHARING_CAP_BPS_DEFAULT;
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed < 0) return PROFIT_SHARING_CAP_BPS_DEFAULT;
      return Math.min(Math.floor(parsed), 10000);
    } catch {
      return PROFIT_SHARING_CAP_BPS_DEFAULT;
    }
  }

  /** 品牌主商户号（= 连锁品牌分账 brand_mchid，平台参数 WX_PAY_SUB_MCH_ID） */
  getBrandMchid(): string {
    try {
      return (this.settings?.get?.('WX_PAY_SUB_MCH_ID') || '').trim();
    } catch {
      return '';
    }
  }

  /** 品牌主商户全称（门店收款时品牌作为分账接收方必传，平台参数 WX_PAY_SP_BRAND_MCH_NAME） */
  getBrandMchName(): string {
    try {
      return (this.settings?.get?.('WX_PAY_SP_BRAND_MCH_NAME') || '').trim();
    } catch {
      return '';
    }
  }

  isBillEnabled(): boolean {
    try {
      return parseBoolean(this.settings?.get?.(PROFIT_SHARING_BILL_ENABLED_KEY));
    } catch {
      return false;
    }
  }

  /**
   * 自动分账执行开关（默认 false = 手动批次放行驱动）：
   *   false：cron 不自动新建分账请求，仅对「已放行微信批次（EXECUTING + WX_PROFIT_SHARING）内流水」发起；
   *   true ：保持旧行为，过售后期自动扫描发起。
   */
  isAutoExecute(): boolean {
    try {
      return parseBoolean(this.settings?.get?.(PROFIT_SHARING_AUTO_EXECUTE_KEY));
    } catch {
      return false;
    }
  }

  getEngineStatus(): ProfitSharingEngineStatus {
    const enabled = this.isEnabled();
    const partnerMode = this.isPartnerMode();
    let partnerClientReady = false;
    try {
      partnerClientReady = this.partnerClient?.isReady?.() ?? false;
    } catch {
      partnerClientReady = false;
    }
    return {
      enabled,
      wxPayMode: this.getWxPayMode(),
      partnerMode,
      brandSharingEnabled: this.isBrandSharingEnabled(),
      effectiveEnabled: enabled && partnerMode,
      afterSaleDays: this.getAfterSaleDays(),
      maxRetry: this.getMaxRetry(),
      billEnabled: this.isBillEnabled(),
      autoExecute: this.isAutoExecute(),
      partnerClientReady,
    };
  }

  // ============================================
  // 定时任务（@Cron 仅本服务单点声明，SettlementModule 单例 provider）
  // ============================================

  /** 每 10 分钟：① 扫描候选发起/解冻 ② 轮询终态 ③ 失败重试 ④ 退款回退补扫 */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async handleCron(): Promise<void> {
    try {
      if (!this.isActive()) return;
      await this.runScan(new Date());
    } catch (err) {
      this.logger.warn(`分账引擎定时扫描异常（不抛出）: ${errorMsgOf(err)}`);
    }
  }

  /** 每日 10:30（微信次日上午 10 点后账单可下载）：申请并下载前一日分账账单做本地对账 */
  @Cron('30 10 * * *', { name: 'profit-sharing-bill' })
  async handleBillCron(): Promise<void> {
    try {
      if (!this.isActive() || !this.isBillEnabled()) return;
      const billDate = formatBeijingDate(new Date(Date.now() - 24 * 3600 * 1000));
      await this.runBillCheck(billDate, new Date());
    } catch (err) {
      this.logger.warn(`分账账单定时任务异常（不抛出）: ${errorMsgOf(err)}`);
    }
  }

  // ============================================
  // 主流程：扫描 / 轮询 / 重试
  // ============================================

  async runScan(
    now = new Date(),
    options?: { ledgerIds?: string[] },
  ): Promise<{
    skipped: boolean;
    reason?: string;
    scanned: number;
    requested: number;
    unfrozen: number;
    failed: number;
    polledOrders: number;
    polledReturns: number;
    retried: number;
    refundReturns: number;
  }> {
    if (!this.isActive()) {
      return {
        skipped: true,
        reason: this.isEnabled() ? 'WX_PAY_MODE_NOT_PARTNER' : 'PROFIT_SHARING_DISABLED',
        scanned: 0,
        requested: 0,
        unfrozen: 0,
        failed: 0,
        polledOrders: 0,
        polledReturns: 0,
        retried: 0,
        refundReturns: 0,
      };
    }

    const summary = {
      skipped: false,
      scanned: 0,
      requested: 0,
      unfrozen: 0,
      failed: 0,
      polledOrders: 0,
      polledReturns: 0,
      retried: 0,
      refundReturns: 0,
    };

    // ① 扫描候选（无执行记录的 PENDING 流水）
    const candidates = await this.scanCandidates(now, options);
    summary.scanned = candidates.scanned;
    summary.requested = candidates.requested;
    summary.unfrozen = candidates.unfrozen;
    summary.failed = candidates.failed;

    // 同一轮内刚创建/刚尝试过的记录不在本轮继续轮询或立即重试（留待下一轮定时任务）
    // ② 轮询 REQUESTED / UNFREEZE_REQUESTED 记录与 PROCESSING 回退
    summary.polledOrders = await this.pollPendingOrders(now, candidates.createdIds);
    summary.polledReturns = await this.pollPendingReturns(now);

    // ③ 失败重试（retryCount < maxRetry）
    summary.retried = await this.retryFailedOrders(now, candidates.createdIds);

    // ④ 已退款订单与 FINISHED 记录缺回退的补建
    summary.refundReturns = await this.backfillRefundReturns(now);

    return summary;
  }

  /**
   * 放行即时触发入口（释放批次后调用，不依赖 10 分钟 cron）：
   * 仅针对指定 ledger 对应的订单扫描发起；是否满足过售后期等基础条件口径不变。
   */
  async executeReleasedLedgers(
    ledgerIds: string[],
    now = new Date(),
  ): Promise<{
    scanned: number;
    requested: number;
    unfrozen: number;
    failed: number;
    createdIds: Set<string>;
  }> {
    return this.scanCandidates(now, { ledgerIds });
  }

  private async scanCandidates(
    now: Date,
    options?: { ledgerIds?: string[] },
  ): Promise<{
    scanned: number;
    requested: number;
    unfrozen: number;
    failed: number;
    createdIds: Set<string>;
  }> {
    const result = {
      scanned: 0,
      requested: 0,
      unfrozen: 0,
      failed: 0,
      createdIds: new Set<string>(),
    };
    const afterSaleDays = this.getAfterSaleDays();
    const cutoff = new Date(now.getTime() - afterSaleDays * 24 * 3600 * 1000);

    const autoExecute = this.isAutoExecute();
    let allowedOrderIds: string[] | null = null;

    if (options?.ledgerIds && options.ledgerIds.length > 0) {
      // 定向触发（放行即时执行）：只处理指定 ledger 对应的订单
      const ledgerTable = this.prisma.profitSharingLedger;
      const ledgers = ledgerTable?.findMany
        ? await ledgerTable.findMany({
            where: { id: { in: options.ledgerIds }, status: 'PENDING' },
          })
        : [];
      allowedOrderIds = [
        ...new Set(ledgers.map((l: any) => l.orderId).filter(Boolean) as string[]),
      ];
      if (allowedOrderIds.length === 0) return result;
    } else if (!autoExecute) {
      // 手动放行驱动：仅候选「存在未移除 item 且所属批次 status=EXECUTING 且 settlementMethod=WX_PROFIT_SHARING」
      const batchTable = (this.prisma as any).profitSharingBatch;
      const itemTable = (this.prisma as any).profitSharingBatchItem;
      if (!batchTable?.findMany || !itemTable?.findMany) return result;
      const executingBatches = await batchTable.findMany({
        where: { status: 'EXECUTING', settlementMethod: 'WX_PROFIT_SHARING' },
      });
      if (!executingBatches.length) return result;
      const items = await itemTable.findMany({
        where: {
          batchId: { in: executingBatches.map((b: any) => b.id) },
          removedAt: null,
        },
      });
      const ledgerIds: string[] = [
        ...new Set(items.map((item: any) => item.ledgerId).filter(Boolean) as string[]),
      ];
      if (ledgerIds.length === 0) return result;
      const ledgerTable = this.prisma.profitSharingLedger;
      const ledgers = ledgerTable?.findMany
        ? await ledgerTable.findMany({
            where: { id: { in: ledgerIds }, status: 'PENDING' },
          })
        : [];
      allowedOrderIds = [
        ...new Set(ledgers.map((l: any) => l.orderId).filter(Boolean) as string[]),
      ];
      if (allowedOrderIds.length === 0) return result;
    }

    const orderWhere: Record<string, any> = {
      status: 'COMPLETED',
      profitSharable: true,
      totalAmountFen: { gt: 0 },
      confirmedAt: { lte: cutoff },
    };
    if (allowedOrderIds) orderWhere.id = { in: allowedOrderIds };

    const orders = await this.prisma.order.findMany({
      where: orderWhere,
      select: {
        id: true,
        orderNo: true,
        totalAmountFen: true,
        paySubMchid: true,
        paidTransactionId: true,
        confirmedAt: true,
        refundedAt: true,
      },
      orderBy: { confirmedAt: 'asc' },
      take: 100,
    });
    if (orders.length === 0) return result;
    result.scanned = orders.length;

    const orderIds = orders.map((o) => o.id);
    const [ledgers, existingRecords] = await Promise.all([
      this.prisma.profitSharingLedger.findMany({
        where: { orderId: { in: orderIds }, status: 'PENDING' },
      }),
      this.prisma.profitSharingOrder.findMany({ where: { orderId: { in: orderIds } } }),
    ]);
    const ledgerByOrder = new Map(ledgers.map((l) => [l.orderId, l]));
    const recordByOrder = new Map(existingRecords.map((r) => [r.orderId, r]));

    for (const order of orders) {
      try {
        if ((order as { refundedAt?: Date | null }).refundedAt) continue;
        if (recordByOrder.has(order.id)) continue; // 已有记录：轮询/重试路径处理
        const ledger = ledgerByOrder.get(order.id);
        if (!ledger) continue;
        if (ledger.status !== 'PENDING') continue;

        const brandSharingEnabled = this.isBrandSharingEnabled();
        const brandMchid = this.getBrandMchid();
        // 出资子商户号：订单收款快照 order.paySubMchid 优先，回落 WX_PAY_SUB_MCH_ID
        const payeeSubMchid = String(order.paySubMchid ?? '').trim() || brandMchid;
        if (brandSharingEnabled ? !brandMchid : !payeeSubMchid) {
          const failedRecord = await this.createConfigFailedRecord(
            order,
            ledger,
            brandSharingEnabled ? '' : brandMchid,
            payeeSubMchid,
            {
              code: PROFIT_SHARING_EXEC_ERRORS.CONFIG_ERROR,
              msg: brandSharingEnabled
                ? '未配置品牌主商户号（WX_PAY_SUB_MCH_ID），无法发起分账，请在管理后台「平台参数 → 微信支付」配置'
                : '未配置收款子商户号（order.paySubMchid 与 WX_PAY_SUB_MCH_ID 均为空），无法发起分账，请在管理后台「平台参数 → 微信支付」配置',
            },
          );
          if (failedRecord?.id) result.createdIds.add(failedRecord.id);
          result.failed += 1;
          await this.syncBatchesForOrderId(order.id, now);
          continue;
        }
        const transactionId = order.paidTransactionId ?? null;
        if (!transactionId) {
          const failedRecord = await this.createConfigFailedRecord(
            order,
            ledger,
            brandMchid,
            payeeSubMchid,
            {
              code: PROFIT_SHARING_EXEC_ERRORS.REQUEST_ERROR,
              msg: '订单缺少微信支付交易号（paidTransactionId），无法发起分账',
            },
          );
          if (failedRecord?.id) result.createdIds.add(failedRecord.id);
          result.failed += 1;
          await this.syncBatchesForOrderId(order.id, now);
          continue;
        }

        const payeeType = this.resolvePayeeType(ledger, order.orderNo);
        this.logDeclaredPayeeMismatch(ledger, order.orderNo, payeeType);
        const resolved = await this.resolveReceivers(ledger, order.orderNo, {
          brandMchid,
          payeeSubMchid,
          payeeType,
        });
        if (!resolved.ok) {
          const isBeauticianSkip =
            resolved.errorCode === PROFIT_SHARING_EXEC_ERRORS.BEAUTICIAN_OFFLINE_SETTLEMENT;
          if (isBeauticianSkip) {
            this.logger.warn(
              `[分账跳过] order=${order.orderNo} ${resolved.errorCode}: ${resolved.errorMsg ?? ''}`,
            );
          }
          const failedRecord = await this.createConfigFailedRecord(
            order,
            ledger,
            brandMchid,
            payeeSubMchid,
            {
              code: resolved.errorCode ?? PROFIT_SHARING_EXEC_ERRORS.REQUEST_ERROR,
              msg: resolved.errorMsg ?? '接收方解析失败',
            },
            // 美容师份额走线下结算：不进入自动重试队列（retryCount 置满），待人工线下结算后关闭
            isBeauticianSkip ? this.getMaxRetry() : 0,
          );
          if (failedRecord?.id) result.createdIds.add(failedRecord.id);
          result.failed += 1;
          await this.syncBatchesForOrderId(order.id, now);
          continue;
        }

        if (resolved.receivers.length === 0) {
          // 无渠道归属或三方应结均为 0 → 解冻剩余资金回订单收款方（门店/品牌）
          const created = await this.createOrderRecord({
            order,
            ledger,
            brandMchid,
            payeeSubMchid,
            transactionId,
            outOrderNo: buildOutOrderNo('PU', order),
            receivers: [],
            status: 'UNFREEZE_REQUESTED',
          });
          if (!created) continue;
          result.createdIds.add(created.id);
          result.unfrozen += 1;
          await this.executeUnfreeze(created as any);
        } else {
          // 先落 REQUESTED 再调微信
          const created = await this.createOrderRecord({
            order,
            ledger,
            brandMchid,
            payeeSubMchid,
            transactionId,
            outOrderNo: buildOutOrderNo('PS', order),
            receivers: resolved.receivers,
            status: 'REQUESTED',
          });
          if (!created) continue;
          result.createdIds.add(created.id);
          result.requested += 1;
          await this.executeRequest(created as any);
        }
      } catch (err) {
        result.failed += 1;
        this.logger.warn(
          `分账候选执行异常（不中断整轮扫描）order=${order.orderNo}: ${errorMsgOf(err)}`,
        );
      }
    }
    return result;
  }

  private async createOrderRecord(params: {
    order: { id: string; orderNo: string; totalAmountFen: number };
    ledger: any;
    brandMchid: string;
    payeeSubMchid?: string | null;
    transactionId: string | null;
    outOrderNo: string;
    receivers: ReceiverSnapshot[];
    status: 'PENDING' | 'REQUESTED' | 'FAILED' | 'UNFREEZE_REQUESTED';
    retryCount?: number;
    lastErrorCode?: string | null;
    lastErrorMsg?: string | null;
  }): Promise<any | null> {
    let spMchid = '';
    try {
      spMchid = this.partnerClient?.getSpMchId?.() || '';
    } catch {
      spMchid = this.settings?.get?.('WX_PAY_SP_MCH_ID') || '';
    }
    try {
      return await this.prisma.profitSharingOrder.create({
        data: {
          orderId: params.order.id,
          orderNo: params.order.orderNo,
          outOrderNo: params.outOrderNo,
          transactionId: params.transactionId,
          brandMchid: params.brandMchid,
          payeeSubMchid: params.payeeSubMchid ?? null,
          spMchid,
          amountFen: params.order.totalAmountFen,
          receivers: params.receivers as any,
          status: params.status,
          retryCount: params.retryCount ?? 0,
          lastErrorCode: params.lastErrorCode ?? null,
          lastErrorMsg: params.lastErrorMsg ?? null,
        },
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        this.logger.log(`分账单并发创建已存在，跳过 order=${params.order.orderNo}`);
        return null;
      }
      throw err;
    }
  }

  private async createConfigFailedRecord(
    order: { id: string; orderNo: string; totalAmountFen: number },
    ledger: any,
    brandMchid: string,
    payeeSubMchid: string,
    error: { code: string; msg: string },
    retryCount = 0,
  ): Promise<any | null> {
    this.logger.warn(`[分账异常] order=${order.orderNo} ${error.code}: ${error.msg}`);
    return this.createOrderRecord({
      order,
      ledger,
      brandMchid,
      payeeSubMchid,
      transactionId: null,
      outOrderNo: buildOutOrderNo('PS', order),
      receivers: [],
      status: 'FAILED',
      retryCount,
      lastErrorCode: error.code,
      lastErrorMsg: error.msg,
    });
  }

  // ============================================
  // 接收方解析（ledger 金额唯一口径 + Merchant 台账商户号/全称）
  // ============================================

  private resolvePayeeType(ledger: any, orderNo?: string): 'BRAND' | 'STORE' {
    if (ledger?.payeeType !== 'STORE') return 'BRAND';
    if (this.isBrandSharingEnabled()) return 'STORE';
    // 普通服务商分账只支持单一收款子商户：历史 STORE 流水回落品牌口径并记告警
    this.logger.warn(
      `[分账收款主体回落] order=${orderNo ?? ledger?.orderNo ?? ''} 历史 STORE 流水在普通服务商分账模式下回落品牌收款（需开启连锁品牌分账 WX_PAY_BRAND_SHARING_ENABLED 才支持门店独立收款）`,
    );
    return 'BRAND';
  }

  /** 规则声明的收款主体（兼容旧快照：无 declaredPayeeType 时回退 rule.payeeType；均无返回 null） */
  private resolveDeclaredPayeeType(ledger: any): 'BRAND' | 'STORE' | null {
    const declared =
      ledger?.ruleSnapshot?.declaredPayeeType ?? ledger?.ruleSnapshot?.rule?.payeeType ?? null;
    if (declared === 'STORE') return 'STORE';
    if (declared === 'BRAND') return 'BRAND';
    return null;
  }

  /** 规则声明收款主体与实际收款主体（ledger.payeeType）不一致时留痕；执行口径仍以 ledger 为准 */
  private logDeclaredPayeeMismatch(ledger: any, orderNo: string, actual: 'BRAND' | 'STORE'): void {
    const declared = this.resolveDeclaredPayeeType(ledger);
    if (declared && declared !== actual) {
      this.logger.warn(
        `[分账收款主体回落] order=${orderNo} 规则声明=${declared} 实际=${actual}（接收方按实际口径解析）`,
      );
    }
  }

  /**
   * 按 ledger 金额与收款方语义解析分账接收方：
   *   - payeeType=STORE（门店收款）：BRAND（品牌抽成）+ DEALER，门店 = 余款方不进 receivers；
   *   - payeeType=BRAND（品牌收款）：DEALER + STORE，品牌 = 余款方不进 receivers；
   *   - 含美容师份额（beauticianAmountFen > 0）：美容师走线下结算，不自动发起微信分账（返回
   *     BEAUTICIAN_OFFLINE_SETTLEMENT 跳过整单，绝不把美容师份额误算给品牌/门店 receiver）；
   *   - 防呆上限自检计入美容师金额（与记账口径一致）：
   *     STORE 收款 品牌 + 经销商 + 美容师 ≤ cap；BRAND 收款 经销商 + 门店 + 美容师 ≤ cap。
   */
  private async resolveReceivers(
    ledger: any,
    orderNo: string,
    options: { brandMchid: string; payeeSubMchid: string; payeeType: 'BRAND' | 'STORE' },
  ): Promise<{
    ok: boolean;
    receivers?: ReceiverSnapshot[];
    errorCode?: string;
    errorMsg?: string;
  }> {
    const { brandMchid, payeeSubMchid, payeeType } = options;
    const receivers: ReceiverSnapshot[] = [];
    const beauticianAmountFen = ledger.beauticianAmountFen ?? 0;
    const capBps = this.getCapBps();
    // 防呆上限与记账引擎同口径：按可分配基数（算账基数 - 手续费）× capBps 计算；
    // 接收方金额一律取 ledger 已固化金额（手续费不进 receivers，余款由 finish 解冻回收款方）
    const calcBaseFen = ledger.calcBaseFen ?? 0;
    const feeAmountFen = ledger.feeAmountFen ?? 0;
    const distributableBaseFen = Math.max(0, calcBaseFen - feeAmountFen);
    const maxFen = Math.floor((distributableBaseFen * capBps) / 10000);

    if (payeeType === 'STORE') {
      const brandAmountFen = ledger.brandAmountFen ?? 0;
      const dealerAmountFen = ledger.dealerAmountFen ?? 0;
      // 防呆上限自检：品牌 + 经销商 + 美容师 ≤ floor(distributableBase × capBps / 10000)
      if (brandAmountFen + dealerAmountFen + beauticianAmountFen > maxFen) {
        return {
          ok: false,
          errorCode: PROFIT_SHARING_EXEC_ERRORS.CAP_EXCEEDED,
          errorMsg: `分账金额超上限：品牌 ${brandAmountFen} + 经销商 ${dealerAmountFen} + 美容师 ${beauticianAmountFen} > 上限 ${maxFen} 分（base=${calcBaseFen}, fee=${feeAmountFen}, capBps=${capBps}）`,
        };
      }
      if (beauticianAmountFen > 0) {
        return {
          ok: false,
          errorCode: PROFIT_SHARING_EXEC_ERRORS.BEAUTICIAN_OFFLINE_SETTLEMENT,
          errorMsg: `含美容师分账份额 ${beauticianAmountFen} 分：美容师份额走线下结算（见对账单），不自动发起微信分账`,
        };
      }

      if (brandAmountFen > 0) {
        if (!brandMchid) {
          return {
            ok: false,
            errorCode: PROFIT_SHARING_EXEC_ERRORS.RECEIVER_MCHID_MISSING,
            errorMsg: '接收方商户号缺失：品牌主商户号未配置（WX_PAY_SUB_MCH_ID）',
          };
        }
        const brandName = this.getBrandMchName();
        if (!brandName) {
          return {
            ok: false,
            errorCode: PROFIT_SHARING_EXEC_ERRORS.RECEIVER_NAME_MISSING,
            errorMsg:
              '接收方商户全称缺失：品牌主商户全称未配置（平台参数 WX_PAY_SP_BRAND_MCH_NAME，分账必传）',
          };
        }
        receivers.push({
          type: 'MERCHANT_ID',
          account: brandMchid,
          name: brandName,
          amountFen: brandAmountFen,
          description: `品牌抽成分账-${orderNo}`,
          beneficiary: 'BRAND',
        });
      }

      if (dealerAmountFen > 0) {
        const resolved = await this.resolveMerchantForBeneficiary('DEALER', ledger);
        if (!resolved.ok)
          return { ok: false, errorCode: resolved.errorCode, errorMsg: resolved.errorMsg };
        const check = this.validateReceiver(resolved.merchant, payeeSubMchid, '经销商');
        if (!check.ok) return { ok: false, errorCode: check.errorCode, errorMsg: check.errorMsg };
        receivers.push({
          type: 'MERCHANT_ID',
          account: check.subMchid,
          name: check.fullName,
          amountFen: dealerAmountFen,
          description: `经销分账-${orderNo}`,
          beneficiary: 'DEALER',
        });
      }

      // storeAmountFen 不进 receivers：门店为余款方，finish=true 解冻回门店
      return { ok: true, receivers };
    }

    // payeeType=BRAND：防呆上限自检 经销商 + 门店 + 美容师 ≤ cap
    const brandPayeeDealerFen = ledger.dealerAmountFen ?? 0;
    const brandPayeeStoreFen = ledger.storeAmountFen ?? 0;
    if (brandPayeeDealerFen + brandPayeeStoreFen + beauticianAmountFen > maxFen) {
      return {
        ok: false,
        errorCode: PROFIT_SHARING_EXEC_ERRORS.CAP_EXCEEDED,
        errorMsg: `分账金额超上限：经销商 ${brandPayeeDealerFen} + 门店 ${brandPayeeStoreFen} + 美容师 ${beauticianAmountFen} > 上限 ${maxFen} 分（base=${calcBaseFen}, fee=${feeAmountFen}, capBps=${capBps}）`,
      };
    }
    if (beauticianAmountFen > 0) {
      return {
        ok: false,
        errorCode: PROFIT_SHARING_EXEC_ERRORS.BEAUTICIAN_OFFLINE_SETTLEMENT,
        errorMsg: `含美容师分账份额 ${beauticianAmountFen} 分：美容师份额走线下结算（见对账单），不自动发起微信分账`,
      };
    }

    if ((ledger.dealerAmountFen ?? 0) > 0) {
      const resolved = await this.resolveMerchantForBeneficiary('DEALER', ledger);
      if (!resolved.ok)
        return { ok: false, errorCode: resolved.errorCode, errorMsg: resolved.errorMsg };
      const check = this.validateReceiver(resolved.merchant, payeeSubMchid, '经销商');
      if (!check.ok) return { ok: false, errorCode: check.errorCode, errorMsg: check.errorMsg };
      if (brandMchid && payeeSubMchid !== brandMchid && check.subMchid === brandMchid) {
        return {
          ok: false,
          errorCode: PROFIT_SHARING_EXEC_ERRORS.RECEIVER_IS_BRAND,
          errorMsg: `接收方商户号不得为品牌主商户号（${brandMchid}），请检查商户台账绑定`,
        };
      }
      receivers.push({
        type: 'MERCHANT_ID',
        account: check.subMchid,
        name: check.fullName,
        amountFen: ledger.dealerAmountFen,
        description: `经销分账-${orderNo}`,
        beneficiary: 'DEALER',
      });
    }

    if ((ledger.storeAmountFen ?? 0) > 0) {
      const resolved = await this.resolveMerchantForBeneficiary('STORE', ledger);
      if (!resolved.ok)
        return { ok: false, errorCode: resolved.errorCode, errorMsg: resolved.errorMsg };
      const check = this.validateReceiver(resolved.merchant, payeeSubMchid, '门店');
      if (!check.ok) return { ok: false, errorCode: check.errorCode, errorMsg: check.errorMsg };
      if (brandMchid && payeeSubMchid !== brandMchid && check.subMchid === brandMchid) {
        return {
          ok: false,
          errorCode: PROFIT_SHARING_EXEC_ERRORS.RECEIVER_IS_BRAND,
          errorMsg: `接收方商户号不得为品牌主商户号（${brandMchid}），请检查商户台账绑定`,
        };
      }
      receivers.push({
        type: 'MERCHANT_ID',
        account: check.subMchid,
        name: check.fullName,
        amountFen: ledger.storeAmountFen,
        description: `门店分账-${orderNo}`,
        beneficiary: 'STORE',
      });
    }

    return { ok: true, receivers };
  }

  private validateReceiver(
    merchant: any,
    forbiddenMchid: string,
    label: string,
  ): { ok: boolean; subMchid?: string; fullName?: string; errorCode?: string; errorMsg?: string } {
    const subMchid = merchant?.subMchid ? String(merchant.subMchid).trim() : '';
    const fullName = merchant?.merchantFullName ? String(merchant.merchantFullName).trim() : '';
    if (!subMchid) {
      return {
        ok: false,
        errorCode: PROFIT_SHARING_EXEC_ERRORS.RECEIVER_MCHID_MISSING,
        errorMsg: `接收方商户号缺失：${label}未完成进件或未绑定 subMchid，请先在商户台账补全`,
      };
    }
    if (forbiddenMchid && subMchid === forbiddenMchid) {
      return {
        ok: false,
        errorCode: PROFIT_SHARING_EXEC_ERRORS.RECEIVER_IS_BRAND,
        errorMsg: `接收方商户号不得为出资方收款商户号（${forbiddenMchid}），请检查商户台账绑定`,
      };
    }
    if (!fullName) {
      return {
        ok: false,
        errorCode: PROFIT_SHARING_EXEC_ERRORS.RECEIVER_NAME_MISSING,
        errorMsg: `接收方商户全称缺失：${label}商户台账未填写 merchantFullName（分账必传）`,
      };
    }
    return { ok: true, subMchid, fullName };
  }

  private async resolveMerchantForBeneficiary(
    beneficiary: 'DEALER' | 'STORE',
    ledger: any,
  ): Promise<{ ok: boolean; merchant?: any; errorCode?: string; errorMsg?: string }> {
    const label = beneficiary === 'DEALER' ? '经销商' : '门店';
    const merchantId = beneficiary === 'DEALER' ? ledger.dealerMerchantId : ledger.storeMerchantId;
    if (merchantId) {
      const merchant = await this.prisma.merchant.findUnique({ where: { id: merchantId } });
      if (merchant) return { ok: true, merchant };
    }

    if (beneficiary === 'DEALER') {
      let dealerId: string | null = ledger.dealerId ?? null;
      if (!dealerId && ledger.dealerExternalId != null) {
        const dealer = await this.prisma.dealer.findUnique({
          where: { externalId: ledger.dealerExternalId },
          select: { id: true },
        });
        dealerId = dealer?.id ?? null;
      }
      if (dealerId) {
        const merchant = await this.prisma.merchant.findUnique({ where: { dealerId } });
        if (merchant) return { ok: true, merchant };
      }
      return {
        ok: false,
        errorCode: PROFIT_SHARING_EXEC_ERRORS.RECEIVER_MCHID_MISSING,
        errorMsg: `接收方商户号缺失：${label}未找到关联商户台账（dealerId=${dealerId ?? '未知'}）`,
      };
    }

    let storeId: string | null = ledger.storeId ?? null;
    if (!storeId && ledger.storeExternalId != null) {
      const store = await this.prisma.store.findUnique({
        where: { externalId: ledger.storeExternalId },
        select: { id: true },
      });
      storeId = store?.id ?? null;
    }
    if (storeId) {
      const merchant = await this.prisma.merchant.findUnique({ where: { storeId } });
      if (merchant) return { ok: true, merchant };
    }
    return {
      ok: false,
      errorCode: PROFIT_SHARING_EXEC_ERRORS.RECEIVER_MCHID_MISSING,
      errorMsg: `接收方商户号缺失：${label}未找到关联商户台账（storeId=${storeId ?? '未知'}）`,
    };
  }

  // ============================================
  // 发起分账 / 解冻
  // ============================================

  private async executeRequest(record: any): Promise<any> {
    const receivers: ReceiverSnapshot[] = Array.isArray(record.receivers) ? record.receivers : [];
    if (receivers.length === 0) {
      const updated = await this.prisma.profitSharingOrder.update({
        where: { id: record.id },
        data: {
          status: 'FAILED',
          lastErrorCode: PROFIT_SHARING_EXEC_ERRORS.RECEIVER_MCHID_MISSING,
          lastErrorMsg: '分账接收方快照为空，无法发起请求',
          retryCount: { increment: 1 },
        },
      });
      await this.syncBatchesForOrderId(record.orderId, new Date());
      return updated;
    }
    try {
      const subMchid = resolvePayeeSubMchid(record);
      const receiverPayload = receivers.slice(0, 50).map((r) => ({
        type: r.type || 'MERCHANT_ID',
        account: r.account,
        name: r.name ?? '',
        amount: r.amountFen,
        description: r.description,
      }));
      const res = this.isBrandSharingEnabled()
        ? await this.partnerClient!.brandProfitSharingRequest({
            brandMchid: record.brandMchid,
            subMchid,
            transactionId: record.transactionId,
            outOrderNo: record.outOrderNo,
            receivers: receiverPayload,
            finish: true,
          })
        : await this.partnerClient!.standardProfitSharingRequest({
            subMchid,
            ...(receiverPayload.some((r) => r.type !== 'MERCHANT_ID')
              ? { appid: this.getPayAppId() }
              : {}),
            transactionId: record.transactionId,
            outOrderNo: record.outOrderNo,
            receivers: receiverPayload,
            unfreezeUnsplit: true,
          });
      return this.applyOrderResponse(record, res, new Date(), true);
    } catch (err) {
      this.logger.warn(
        `分账请求失败 order=${record.orderNo} out=${record.outOrderNo}: ${errorMsgOf(err)}`,
      );
      const updated = await this.prisma.profitSharingOrder.update({
        where: { id: record.id },
        data: {
          status: 'FAILED',
          lastErrorCode: errorCodeOf(err),
          lastErrorMsg: errorMsgOf(err),
          rawResponse: ((err as WechatPayApiError)?.rawResponse ?? null) as any,
          retryCount: { increment: 1 },
        },
      });
      await this.syncBatchesForOrderId(record.orderId, new Date());
      return updated;
    }
  }

  private async executeUnfreeze(record: any): Promise<any> {
    try {
      const unfreezeInput = {
        subMchid: resolvePayeeSubMchid(record),
        transactionId: record.transactionId,
        outOrderNo: record.outOrderNo,
        description: `分账完结-${record.orderNo}`,
      };
      const res = this.isBrandSharingEnabled()
        ? await this.partnerClient!.brandProfitSharingUnfreeze(unfreezeInput)
        : await this.partnerClient!.standardProfitSharingUnfreeze(unfreezeInput);
      const updated = await this.prisma.profitSharingOrder.update({
        where: { id: record.id },
        data: {
          status: 'UNFROZEN',
          completedAt: new Date(),
          rawResponse: res as any,
          lastErrorCode: null,
          lastErrorMsg: null,
        },
      });
      await this.syncBatchesForOrderId(record.orderId, new Date());
      return updated;
    } catch (err) {
      this.logger.warn(
        `解冻请求失败 order=${record.orderNo} out=${record.outOrderNo}: ${errorMsgOf(err)}`,
      );
      const updated = await this.prisma.profitSharingOrder.update({
        where: { id: record.id },
        data: {
          status: 'UNFREEZE_FAILED',
          lastErrorCode: errorCodeOf(err),
          lastErrorMsg: errorMsgOf(err),
          rawResponse: ((err as WechatPayApiError)?.rawResponse ?? null) as any,
          retryCount: { increment: 1 },
        },
      });
      await this.syncBatchesForOrderId(record.orderId, new Date());
      return updated;
    }
  }

  /** 根据请求/查询响应更新记录终态 */
  private async applyOrderResponse(
    record: any,
    res: BrandProfitSharingResponse,
    now: Date,
    fromRequest = false,
  ): Promise<any> {
    const evaluation = evaluateBrandProfitSharingResponse(res);
    if (evaluation.status === 'FINISHED') {
      const updated = await this.prisma.profitSharingOrder.update({
        where: { id: record.id },
        data: {
          status: 'FINISHED',
          completedAt: now,
          lastQueriedAt: now,
          rawResponse: res as any,
          lastErrorCode: null,
          lastErrorMsg: null,
        },
      });
      await this.syncBatchesForOrderId(record.orderId, now);
      return updated;
    }
    if (evaluation.status === 'FAILED') {
      const updated = await this.prisma.profitSharingOrder.update({
        where: { id: record.id },
        data: {
          status: 'FAILED',
          lastQueriedAt: now,
          rawResponse: res as any,
          lastErrorCode: evaluation.errorCode ?? 'RECEIVER_CLOSED',
          lastErrorMsg: evaluation.errorMsg ?? '分账失败',
          retryCount: { increment: 1 },
        },
      });
      await this.syncBatchesForOrderId(record.orderId, now);
      return updated;
    }
    // PROCESSING：保持 REQUESTED 待下一轮查询
    return this.prisma.profitSharingOrder.update({
      where: { id: record.id },
      data: {
        status: 'REQUESTED',
        lastQueriedAt: now,
        rawResponse: res as any,
        lastErrorCode: null,
        lastErrorMsg: null,
      },
    });
  }

  // ============================================
  // 批次状态回流：ProfitSharingOrder 终态同步批次 SETTLED / PARTIAL_FAILED
  // ============================================

  /** 订单执行记录终态变化后，同步该流水所属 EXECUTING/PARTIAL_FAILED 微信批次状态（异常不抛出） */
  private async syncBatchesForOrderId(orderId: string, now = new Date()): Promise<void> {
    try {
      const itemTable = (this.prisma as any).profitSharingBatchItem;
      const batchTable = (this.prisma as any).profitSharingBatch;
      if (!itemTable?.findMany || !batchTable?.findMany) return;
      const ledger = await this.prisma.profitSharingLedger.findUnique({ where: { orderId } });
      if (!ledger) return;
      const items = await itemTable.findMany({
        where: { ledgerId: ledger.id, removedAt: null },
      });
      if (!Array.isArray(items) || items.length === 0) return;
      const batchIds = [...new Set(items.map((item: any) => item.batchId))];
      const batches = await batchTable.findMany({ where: { id: { in: batchIds } } });
      for (const batch of batches) {
        if (
          batch.settlementMethod === 'WX_PROFIT_SHARING' &&
          ['EXECUTING', 'PARTIAL_FAILED'].includes(batch.status)
        ) {
          await this.syncBatchStatus(batch.id, now);
        }
      }
    } catch (err) {
      this.logger.warn(`批次状态回流异常（不中断分账引擎）orderId=${orderId}: ${errorMsgOf(err)}`);
    }
  }

  /**
   * 按批次内所有明细对应流水的执行记录重算批次状态：
   *   - 全部 FINISHED/UNFROZEN → SETTLED（并同步全份额结清流水 ledger.status=SETTLED_OFFLINE）；
   *   - 任一 FAILED/UNFREEZE_FAILED/CANCELLED（或无流水/流水作废）→ PARTIAL_FAILED；
   *   - 仍在请求中（REQUESTED/PENDING）→ 保持 EXECUTING。
   * 重试成功后（FINISHED）可再次调用回到 SETTLED。
   */
  async syncBatchStatus(batchId: string, now = new Date()): Promise<any> {
    const batch = await this.prisma.profitSharingBatch.findUnique({ where: { id: batchId } });
    if (!batch) return null;
    if (batch.settlementMethod !== 'WX_PROFIT_SHARING') return batch;
    if (!['EXECUTING', 'PARTIAL_FAILED', 'SETTLED'].includes(batch.status)) return batch;
    const items = await this.prisma.profitSharingBatchItem.findMany({
      where: { batchId, removedAt: null },
    });
    if (!items.length) return batch;
    const ledgerIds = items.map((item: any) => item.ledgerId);
    const ledgers = await this.prisma.profitSharingLedger.findMany({
      where: { id: { in: ledgerIds } },
    });
    const ledgerMap = new Map(ledgers.map((l: any) => [l.id, l]));
    const orderIds = ledgers.map((l: any) => l.orderId).filter(Boolean);
    const orders = orderIds.length
      ? await this.prisma.profitSharingOrder.findMany({
          where: { orderId: { in: orderIds } },
        })
      : [];
    const orderByOrderId = new Map(orders.map((o: any) => [o.orderId, o]));

    let allSettled = items.length > 0;
    let anyFailed = false;
    for (const item of items) {
      const ledger = ledgerMap.get(item.ledgerId);
      if (!ledger || ledger.status === 'VOID') {
        allSettled = false;
        anyFailed = true;
        continue;
      }
      const order = orderByOrderId.get(ledger.orderId);
      const status = order?.status;
      if (status === 'FINISHED' || status === 'UNFROZEN') continue;
      allSettled = false;
      if (status === 'FAILED' || status === 'UNFREEZE_FAILED' || status === 'CANCELLED') {
        anyFailed = true;
      }
    }

    let nextStatus = batch.status;
    if (allSettled) nextStatus = 'SETTLED';
    else if (anyFailed) nextStatus = 'PARTIAL_FAILED';
    else if (batch.status === 'PARTIAL_FAILED') nextStatus = 'EXECUTING';

    if (nextStatus === batch.status) {
      if (nextStatus === 'SETTLED') {
        await this.syncFullySettledLedgers(
          ledgerIds,
          now,
          batch.settledBy ?? null,
          batch.settleNote ?? null,
        );
      }
      return batch;
    }
    const updated = await this.prisma.profitSharingBatch.update({
      where: { id: batch.id },
      data: {
        status: nextStatus,
        ...(nextStatus === 'SETTLED' ? { settledAt: now } : {}),
      },
    });
    if (nextStatus === 'SETTLED') {
      await this.syncFullySettledLedgers(
        ledgerIds,
        now,
        batch.settledBy ?? null,
        batch.settleNote ?? null,
      );
    }
    return updated;
  }

  /** 微信分账完成后：把「全部正数受益方份额均已结清」的流水同步置 SETTLED_OFFLINE（兼容展示字段） */
  private async syncFullySettledLedgers(
    ledgerIds: string[],
    now: Date,
    settledBy: string | null,
    settleNote: string | null,
  ): Promise<void> {
    if (ledgerIds.length === 0) return;
    const ledgers = await this.prisma.profitSharingLedger.findMany({
      where: { id: { in: ledgerIds } },
    });
    if (!ledgers.length) return;
    const itemsMap = await loadItemsWithBatchesForLedgers(this.prisma, ledgerIds);
    const orderStatusMap = await loadOrderStatusMapForLedgers(this.prisma, ledgers);
    for (const ledger of ledgers) {
      if (ledger.status === 'VOID' || ledger.status === 'SETTLED_OFFLINE') continue;
      const states = deriveLedgerShareStates(ledger, itemsMap.get(ledger.id) ?? [], orderStatusMap);
      if (!isLedgerFullySettled(ledger, states)) continue;
      await this.prisma.profitSharingLedger.update({
        where: { id: ledger.id },
        data: {
          status: 'SETTLED_OFFLINE',
          settledAt: ledger.settledAt ?? now,
          settledBy: ledger.settledBy ?? settledBy,
          settleNote: ledger.settleNote ?? settleNote,
        },
      });
    }
  }

  // ============================================
  // 轮询终态 / 失败重试
  // ============================================

  async pollPendingOrders(now = new Date(), excludeIds?: Set<string>): Promise<number> {
    const rows = (
      await this.prisma.profitSharingOrder.findMany({
        where: { status: { in: ['REQUESTED', 'UNFREEZE_REQUESTED'] } },
        orderBy: { lastQueriedAt: 'asc' },
        take: 100,
      })
    ).filter((r) => !excludeIds?.has(r.id));
    let count = 0;
    for (const record of rows) {
      try {
        if (record.status === 'UNFREEZE_REQUESTED') {
          // 解冻为同步接口：仅崩溃残留记录重新调用同单号幂等补齐
          await this.executeUnfreeze(record);
        } else {
          await this.pollOrderRecord(record, now);
        }
        count += 1;
      } catch (err) {
        this.logger.warn(`分账查单异常（不中断轮询）out=${record.outOrderNo}: ${errorMsgOf(err)}`);
      }
    }
    return count;
  }

  private async pollOrderRecord(record: any, now: Date): Promise<any> {
    try {
      const queryInput = {
        subMchid: resolvePayeeSubMchid(record),
        transactionId: record.transactionId,
        outOrderNo: record.outOrderNo,
      };
      const res = this.isBrandSharingEnabled()
        ? await this.partnerClient!.brandProfitSharingQuery(queryInput)
        : await this.partnerClient!.standardProfitSharingQuery(queryInput);
      return this.applyOrderResponse(record, res, now, false);
    } catch (err) {
      this.logger.warn(`分账查单失败 out=${record.outOrderNo}: ${errorMsgOf(err)}`);
      return this.prisma.profitSharingOrder.update({
        where: { id: record.id },
        data: {
          lastQueriedAt: now,
          lastErrorCode: errorCodeOf(err),
          lastErrorMsg: errorMsgOf(err),
        },
      });
    }
  }

  async retryFailedOrders(now = new Date(), excludeIds?: Set<string>): Promise<number> {
    const maxRetry = this.getMaxRetry();
    const rows = (
      await this.prisma.profitSharingOrder.findMany({
        where: {
          status: { in: ['FAILED', 'UNFREEZE_FAILED'] },
          retryCount: { lt: maxRetry },
        },
        orderBy: { recordedAt: 'asc' },
        take: 100,
      })
    ).filter((r) => !excludeIds?.has(r.id));
    let count = 0;
    for (const record of rows) {
      try {
        await this.retryRecord(record, false, now);
        count += 1;
      } catch (err) {
        this.logger.warn(`分账重试异常（不中断扫描）out=${record.outOrderNo}: ${errorMsgOf(err)}`);
      }
    }
    return count;
  }

  private async retryRecord(record: any, force: boolean, now = new Date()): Promise<any> {
    if (!force) {
      const maxRetry = this.getMaxRetry();
      if ((record.retryCount ?? 0) >= maxRetry) return record;
    }
    if (record.status === 'UNFREEZE_FAILED' || record.status === 'UNFREEZE_REQUESTED') {
      await this.prisma.profitSharingOrder.update({
        where: { id: record.id },
        data: { status: 'UNFREEZE_REQUESTED' },
      });
      return this.executeUnfreeze({ ...record, status: 'UNFREEZE_REQUESTED' });
    }
    if (record.status === 'FAILED' || record.status === 'PENDING') {
      let receivers = (Array.isArray(record.receivers)
        ? record.receivers
        : []) as unknown as ReceiverSnapshot[];
      const brandMchid = String(record.brandMchid || '').trim() || this.getBrandMchid();
      const payeeSubMchid =
        resolvePayeeSubMchid({ payeeSubMchid: record.payeeSubMchid, brandMchid }) || brandMchid;
      const brandSharingEnabled = this.isBrandSharingEnabled();
      if (brandSharingEnabled ? !brandMchid : !payeeSubMchid) {
        const updated = await this.prisma.profitSharingOrder.update({
          where: { id: record.id },
          data: {
            status: 'FAILED',
            lastErrorCode: PROFIT_SHARING_EXEC_ERRORS.CONFIG_ERROR,
            lastErrorMsg: brandSharingEnabled
              ? '未配置品牌主商户号（WX_PAY_SUB_MCH_ID），无法发起分账，请在管理后台「平台参数 → 微信支付」配置'
              : '未配置收款子商户号（order.paySubMchid 与 WX_PAY_SUB_MCH_ID 均为空），无法发起分账，请在管理后台「平台参数 → 微信支付」配置',
            retryCount: { increment: 1 },
          },
        });
        await this.syncBatchesForOrderId(record.orderId, now);
        return updated;
      }
      const next: any = { ...record, brandMchid, payeeSubMchid: payeeSubMchid || null, receivers };
      if (receivers.length === 0) {
        // 配置缺失型失败：重解析商户台账/接收方（按 ledger.payeeType），补齐后复用同一 outOrderNo 重试
        const ledger = await this.prisma.profitSharingLedger.findUnique({
          where: { orderId: record.orderId },
        });
        if (ledger) {
          const payeeType = this.resolvePayeeType(ledger, record.orderNo);
          this.logDeclaredPayeeMismatch(ledger, record.orderNo, payeeType);
          const resolved = await this.resolveReceivers(ledger, record.orderNo, {
            brandMchid,
            payeeSubMchid,
            payeeType,
          });
          if (!resolved.ok) {
            const updated = await this.prisma.profitSharingOrder.update({
              where: { id: record.id },
              data: {
                status: 'FAILED',
                lastErrorCode: resolved.errorCode ?? PROFIT_SHARING_EXEC_ERRORS.REQUEST_ERROR,
                lastErrorMsg: resolved.errorMsg ?? '接收方解析失败',
                retryCount: { increment: 1 },
              },
            });
            await this.syncBatchesForOrderId(record.orderId, now);
            return updated;
          }
          receivers = resolved.receivers;
          next.receivers = receivers;
        }
      }
      if (receivers.length > 0 && record.status !== 'REQUESTED') {
        await this.prisma.profitSharingOrder.update({
          where: { id: record.id },
          data: {
            status: 'REQUESTED',
            receivers: receivers as any,
            brandMchid,
            payeeSubMchid: next.payeeSubMchid,
          },
        });
        next.status = 'REQUESTED';
      }
      if (receivers.length === 0) {
        // 原解冻记录不在此分支（UNFREEZE_FAILED 已分流）；兜底按解冻重试
        await this.prisma.profitSharingOrder.update({
          where: { id: record.id },
          data: {
            status: 'UNFREEZE_REQUESTED',
            brandMchid,
            payeeSubMchid: next.payeeSubMchid,
          },
        });
        return this.executeUnfreeze({ ...next, status: 'UNFREEZE_REQUESTED' });
      }
      return this.executeRequest(next);
    }
    return record;
  }

  // ============================================
  // 退款联动：取消未分账 / 生成分账回退
  // ============================================

  /**
   * 退款完成后旁路调用（失败不阻塞退款主流程）：
   *   - 全额退款且记录尚未成功分账（PENDING/FAILED/UNFREEZE_FAILED）→ CANCELLED；
   *   - 已 FINISHED → 按累计退款金额占比向下取整生成 ProfitSharingReturn 并调用 /returnorders。
   */
  async handleRefundForOrder(orderId: string): Promise<{
    cancelled: boolean;
    created: number;
    skippedReason?: string;
  }> {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) return { cancelled: false, created: 0, skippedReason: 'ORDER_NOT_FOUND' };

    const record = await this.prisma.profitSharingOrder.findUnique({ where: { orderId } });
    if (!record) return { cancelled: false, created: 0, skippedReason: 'NO_RECORD' };

    const refundedFen = order.refundAmountFen ?? 0;
    const isFullRefund = order.totalAmountFen === 0 || refundedFen >= order.totalAmountFen;

    if (
      isFullRefund &&
      ['PENDING', 'FAILED', 'UNFREEZE_FAILED', 'UNFREEZE_REQUESTED'].includes(record.status)
    ) {
      await this.prisma.profitSharingOrder.update({
        where: { id: record.id },
        data: {
          status: 'CANCELLED',
          lastErrorMsg: `全额退款取消（原状态 ${record.status}）`,
        },
      });
      return { cancelled: true, created: 0 };
    }

    if (record.status !== 'FINISHED') {
      return { cancelled: false, created: 0, skippedReason: record.status };
    }
    if (refundedFen <= 0 || order.totalAmountFen <= 0) {
      return { cancelled: false, created: 0, skippedReason: 'NO_REFUND_AMOUNT' };
    }
    const created = await this.createReturnsForRefund(order, record);
    return { cancelled: false, created };
  }

  private async createReturnsForRefund(order: any, record: any): Promise<number> {
    const totalAmountFen = order.totalAmountFen ?? 0;
    const refundedFen = order.refundAmountFen ?? 0;
    if (totalAmountFen <= 0 || refundedFen <= 0) return 0;

    const receivers = (Array.isArray(record.receivers)
      ? record.receivers
      : []) as unknown as ReceiverSnapshot[];
    if (receivers.length === 0) return 0;

    const existingReturns = await this.prisma.profitSharingReturn.findMany({
      where: { profitSharingOrderId: record.id },
    });

    let created = 0;
    for (const receiver of receivers) {
      if (!receiver.account || (receiver.amountFen ?? 0) <= 0) continue;
      // 按累计退款金额占比向下取整，且不超过该接收方已分金额
      const targetFen = Math.min(
        receiver.amountFen,
        Math.floor((receiver.amountFen * refundedFen) / totalAmountFen),
      );
      const activeReturnedFen = existingReturns
        .filter(
          (r: any) =>
            r.receiverAccount === receiver.account && ['SUCCESS', 'PROCESSING'].includes(r.status),
        )
        .reduce((sum: number, r: any) => sum + (r.amountFen ?? 0), 0);
      const amountFen = Math.min(
        targetFen - activeReturnedFen,
        receiver.amountFen - activeReturnedFen,
      );
      if (amountFen <= 0) continue;

      const outReturnNo = buildOutReturnNo(record.id, receiver.account, refundedFen);
      const existing = existingReturns.find((r: any) => r.outReturnNo === outReturnNo);
      if (existing) continue; // 同退款事件已建/已失败，幂等跳过（不重复扣款）

      let returnRecord: any;
      try {
        returnRecord = await this.prisma.profitSharingReturn.create({
          data: {
            outReturnNo,
            profitSharingOrderId: record.id,
            outOrderNo: record.outOrderNo,
            orderId: record.orderId,
            receiverAccount: receiver.account,
            receiverName: receiver.name ?? null,
            beneficiary: receiver.beneficiary ?? null,
            amountFen,
            description: `退款分账回退-${order.orderNo}`,
            status: 'PENDING',
          },
        });
      } catch (err) {
        if (isUniqueConstraintError(err)) continue;
        throw err;
      }
      await this.executeReturn(returnRecord, record);
      created += 1;
    }
    return created;
  }

  private async executeReturn(returnRecord: any, record: any): Promise<any> {
    try {
      const returnInput = {
        subMchid: resolvePayeeSubMchid(record),
        outOrderNo: record.outOrderNo,
        outReturnNo: returnRecord.outReturnNo,
        returnMchid: returnRecord.receiverAccount,
        amount: returnRecord.amountFen,
        description: returnRecord.description,
      };
      const res = this.isBrandSharingEnabled()
        ? await this.partnerClient!.brandProfitSharingReturn(returnInput)
        : await this.partnerClient!.standardProfitSharingReturn(returnInput);
      const evaluation = evaluateBrandProfitSharingReturnResponse(res);
      return this.prisma.profitSharingReturn.update({
        where: { id: returnRecord.id },
        data: {
          status: evaluation.status,
          returnOrderNo: (res as any)?.return_no ?? null,
          failReason: evaluation.failReason ?? null,
          rawResponse: res as any,
        },
      });
    } catch (err) {
      this.logger.warn(
        `分账回退请求失败 outReturn=${returnRecord.outReturnNo}: ${errorMsgOf(err)}`,
      );
      return this.prisma.profitSharingReturn.update({
        where: { id: returnRecord.id },
        data: {
          status: 'FAILED',
          failReason: `${errorCodeOf(err)}: ${errorMsgOf(err)}`,
          rawResponse: ((err as WechatPayApiError)?.rawResponse ?? null) as any,
        },
      });
    }
  }

  /** 补扫：已退款订单与 FINISHED 记录缺回退的补建 */
  async backfillRefundReturns(now = new Date()): Promise<number> {
    const orders = await this.prisma.order.findMany({
      where: { status: 'REFUNDED', refundAmountFen: { gt: 0 } },
      select: { id: true, orderNo: true, totalAmountFen: true, refundAmountFen: true },
      orderBy: { refundedAt: 'desc' },
      take: 100,
    });
    if (orders.length === 0) return 0;
    const records = await this.prisma.profitSharingOrder.findMany({
      where: {
        orderId: { in: orders.map((o) => o.id) },
        status: 'FINISHED',
      },
    });
    if (records.length === 0) return 0;
    const recordByOrder = new Map(records.map((r) => [r.orderId, r]));
    let created = 0;
    for (const order of orders) {
      const record = recordByOrder.get(order.id);
      if (!record) continue;
      try {
        created += await this.createReturnsForRefund(order, record);
      } catch (err) {
        this.logger.warn(`退款回退补扫异常 order=${order.orderNo}: ${errorMsgOf(err)}`);
      }
    }
    return created;
  }

  // ============================================
  // 分账回退轮询 / 手动操作
  // ============================================

  async pollPendingReturns(now = new Date()): Promise<number> {
    const rows = await this.prisma.profitSharingReturn.findMany({
      where: { status: 'PROCESSING' },
      orderBy: { updatedAt: 'asc' },
      take: 100,
    });
    let count = 0;
    for (const row of rows) {
      try {
        await this.pollReturnRecord(row);
        count += 1;
      } catch (err) {
        this.logger.warn(`分账回退查单异常 outReturn=${row.outReturnNo}: ${errorMsgOf(err)}`);
      }
    }
    return count;
  }

  private async pollReturnRecord(returnRecord: any): Promise<any> {
    const record = await this.prisma.profitSharingOrder.findUnique({
      where: { id: returnRecord.profitSharingOrderId },
    });
    if (!record) return returnRecord;
    try {
      const returnQueryInput = {
        subMchid: resolvePayeeSubMchid(record),
        outReturnNo: returnRecord.outReturnNo,
        outOrderNo: returnRecord.outOrderNo,
      };
      const res = this.isBrandSharingEnabled()
        ? await this.partnerClient!.brandProfitSharingReturnQuery(returnQueryInput)
        : await this.partnerClient!.standardProfitSharingReturnQuery(returnQueryInput);
      const evaluation = evaluateBrandProfitSharingReturnResponse(res);
      return this.prisma.profitSharingReturn.update({
        where: { id: returnRecord.id },
        data: {
          status: evaluation.status,
          returnOrderNo: (res as any)?.return_no ?? returnRecord.returnOrderNo ?? null,
          failReason: evaluation.failReason ?? null,
          rawResponse: res as any,
        },
      });
    } catch (err) {
      this.logger.warn(
        `分账回退查单失败 outReturn=${returnRecord.outReturnNo}: ${errorMsgOf(err)}`,
      );
      return returnRecord;
    }
  }

  async queryOrderById(id: string): Promise<any> {
    const record = await this.prisma.profitSharingOrder.findUnique({ where: { id } });
    if (!record) {
      throw new NotFoundBusinessException(
        'ProfitSharingOrder',
        id,
        PROFIT_SHARING_EXEC_ERRORS.ORDER_NOT_FOUND,
      );
    }
    if (record.status === 'REQUESTED') {
      return this.pollOrderRecord(record, new Date());
    }
    if (record.status === 'UNFREEZE_REQUESTED') {
      return this.executeUnfreeze(record);
    }
    if (record.status === 'FAILED' && record.transactionId) {
      // 失败记录也尝试查一次：可确认接收方终态或补全失败原因
      return this.pollOrderRecord(record, new Date());
    }
    return record;
  }

  async retryOrderById(id: string): Promise<any> {
    const record = await this.prisma.profitSharingOrder.findUnique({ where: { id } });
    if (!record) {
      throw new NotFoundBusinessException(
        'ProfitSharingOrder',
        id,
        PROFIT_SHARING_EXEC_ERRORS.ORDER_NOT_FOUND,
      );
    }
    if (['FINISHED', 'UNFROZEN', 'CANCELLED'].includes(record.status)) {
      throw new ValidationException(`当前状态 ${record.status} 不可重试`);
    }
    if (record.status === 'REQUESTED') {
      return this.pollOrderRecord(record, new Date());
    }
    return this.retryRecord(record, true, new Date());
  }

  async createManualReturn(input: CreateProfitSharingReturnInput): Promise<any> {
    const record = await this.prisma.profitSharingOrder.findUnique({
      where: { id: input.profitSharingOrderId },
    });
    if (!record) {
      throw new NotFoundBusinessException(
        'ProfitSharingOrder',
        input.profitSharingOrderId,
        PROFIT_SHARING_EXEC_ERRORS.ORDER_NOT_FOUND,
      );
    }
    if (record.status !== 'FINISHED') {
      throw new ValidationException(
        `仅在分账完成（FINISHED）后可发起回退，当前状态 ${record.status}`,
      );
    }
    const receivers = (Array.isArray(record.receivers)
      ? record.receivers
      : []) as unknown as ReceiverSnapshot[];
    const receiver = receivers.find((r) => r.account === input.receiverAccount);
    if (!receiver) {
      throw new ValidationException(`该分账单不存在接收方商户号 ${input.receiverAccount}`);
    }
    const existing = await this.prisma.profitSharingReturn.findMany({
      where: { profitSharingOrderId: record.id, receiverAccount: receiver.account },
    });
    // 累计不超过该接收方已分金额（已成功/处理中/待处理回退扣减）
    const occupiedFen = existing
      .filter((r: any) => ['SUCCESS', 'PROCESSING', 'PENDING'].includes(r.status))
      .reduce((sum: number, r: any) => sum + (r.amountFen ?? 0), 0);
    const remainingFen = Math.max(0, (receiver.amountFen ?? 0) - occupiedFen);
    if (input.amountFen > remainingFen) {
      throw new ValidationException(
        `回退金额 ${input.amountFen} 分超过接收方可回退余额 ${remainingFen} 分`,
      );
    }
    const description = input.description?.trim() || `手动分账回退-${record.orderNo}`;
    const outReturnNo = buildOutReturnNo(
      record.id,
      receiver.account,
      occupiedFen + input.amountFen,
      `manual:${description}`,
    );
    const existingSame = existing.find((r: any) => r.outReturnNo === outReturnNo);
    if (existingSame) {
      // 同参数重复提交：复用原回退单号幂等重试
      return this.executeReturn(existingSame, record);
    }
    const created = await this.prisma.profitSharingReturn.create({
      data: {
        outReturnNo,
        profitSharingOrderId: record.id,
        outOrderNo: record.outOrderNo,
        orderId: record.orderId,
        receiverAccount: receiver.account,
        receiverName: receiver.name ?? null,
        beneficiary: input.beneficiary ?? receiver.beneficiary ?? null,
        amountFen: input.amountFen,
        description,
        status: 'PENDING',
      },
    });
    return this.executeReturn(created, record);
  }

  async queryReturnById(id: string): Promise<any> {
    const returnRecord = await this.prisma.profitSharingReturn.findUnique({ where: { id } });
    if (!returnRecord) {
      throw new NotFoundBusinessException(
        'ProfitSharingReturn',
        id,
        PROFIT_SHARING_EXEC_ERRORS.RETURN_NOT_FOUND,
      );
    }
    return this.pollReturnRecord(returnRecord);
  }

  // ============================================
  // 每日分账账单
  // ============================================

  async runBillCheck(requestedBillDate?: string, now = new Date()): Promise<any> {
    if (!this.isActive()) {
      return {
        skipped: true,
        reason: this.isEnabled() ? 'WX_PAY_MODE_NOT_PARTNER' : 'PROFIT_SHARING_DISABLED',
      };
    }
    const billDate =
      requestedBillDate ?? formatBeijingDate(new Date(now.getTime() - 24 * 3600 * 1000));

    const existing = await this.prisma.profitSharingBill.findUnique({
      where: { billDate_billType: { billDate, billType: BILL_TYPE_PROFIT_SHARING } },
    });
    if (existing && (existing.status === 'CHECKED' || existing.status === 'DOWNLOADED')) {
      // 同日同类型已落库且已下载/已核对：不重复申请
      return existing;
    }

    let bill: any;
    if (existing) {
      bill = await this.prisma.profitSharingBill.update({
        where: { id: existing.id },
        data: { status: 'APPLIED', error: null },
      });
    } else {
      try {
        bill = await this.prisma.profitSharingBill.create({
          data: {
            billDate,
            billType: BILL_TYPE_PROFIT_SHARING,
            status: 'APPLIED',
            appliedAt: now,
          },
        });
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          bill = await this.prisma.profitSharingBill.findUnique({
            where: { billDate_billType: { billDate, billType: BILL_TYPE_PROFIT_SHARING } },
          });
          if (!bill) throw err;
        } else {
          throw err;
        }
      }
    }

    let downloadUrl: string | undefined;
    let hashType: string | undefined;
    let hashValue: string | undefined;
    try {
      const subMchid = (this.settings?.get?.('WX_PAY_SUB_MCH_ID') || '').trim() || undefined;
      const billInput = { billDate, subMchid, tarType: 'GZIP' as const };
      const applied = this.isBrandSharingEnabled()
        ? await this.partnerClient!.brandProfitSharingBillApply(billInput)
        : await this.partnerClient!.standardProfitSharingBillApply(billInput);
      downloadUrl = applied?.download_url;
      hashType = applied?.hash_type;
      hashValue = applied?.hash_value;
      if (!downloadUrl) throw new Error('申请分账账单未返回 download_url');
      bill = await this.prisma.profitSharingBill.update({
        where: { id: bill.id },
        data: { status: 'APPLIED', downloadUrl, appliedAt: now, error: null },
      });
    } catch (err) {
      const message = errorMsgOf(err);
      this.logger.warn(`申请分账账单失败 billDate=${billDate}: ${message}`);
      return this.prisma.profitSharingBill.update({
        where: { id: bill.id },
        data: { status: 'FAILED', error: `申请失败: ${errorCodeOf(err)} ${message}` },
      });
    }

    let downloaded: { text: string; sha256: string };
    try {
      const downloadExpected = { hashType, hashValue };
      downloaded = this.isBrandSharingEnabled()
        ? await this.partnerClient!.brandProfitSharingBillDownload(downloadUrl, downloadExpected)
        : await this.partnerClient!.standardProfitSharingBillDownload(
            downloadUrl,
            downloadExpected,
          );
      bill = await this.prisma.profitSharingBill.update({
        where: { id: bill.id },
        data: {
          status: 'DOWNLOADED',
          sha256: downloaded.sha256,
          downloadedAt: now,
          error: null,
        },
      });
    } catch (err) {
      const message = errorMsgOf(err);
      this.logger.warn(`下载分账账单失败 billDate=${billDate}: ${message}`);
      return this.prisma.profitSharingBill.update({
        where: { id: bill.id },
        data: { status: 'FAILED', error: `下载失败: ${errorCodeOf(err)} ${message}` },
      });
    }

    // 解析与本地 FINISHED 汇总比对（解析失败降级：保留下载摘要与错误，不中断）
    const parsed = parseProfitSharingBillText(downloaded.text);
    const dayStart = new Date(`${billDate}T00:00:00+08:00`);
    const dayEnd = new Date(dayStart.getTime() + 24 * 3600 * 1000);
    const finished = await this.prisma.profitSharingOrder.findMany({
      where: { status: 'FINISHED', completedAt: { gte: dayStart, lt: dayEnd } },
    });
    // 本地 receivers 合计（门店收款单含 BRAND 接收方 + 经销商）与账单分账合计核对
    const localReceiverAmountFen = finished.reduce((sum: number, r: any) => {
      const receivers: ReceiverSnapshot[] = Array.isArray(r.receivers) ? r.receivers : [];
      return sum + receivers.reduce((s, x) => s + (x.amountFen ?? 0), 0);
    }, 0);
    const localOrderAmountFen = finished.reduce(
      (sum: number, r: any) => sum + (r.amountFen ?? 0),
      0,
    );

    const differences: {
      field: string;
      local: number | null;
      bill: number | null;
      diff: number | null;
    }[] = [];
    if (parsed.parsed) {
      if (parsed.detailCount !== finished.length) {
        differences.push({
          field: 'detailCount',
          local: finished.length,
          bill: parsed.detailCount,
          diff: parsed.detailCount - finished.length,
        });
      }
      if (parsed.amountFen !== localReceiverAmountFen) {
        differences.push({
          field: 'amountFen',
          local: localReceiverAmountFen,
          bill: parsed.amountFen,
          diff: parsed.amountFen - localReceiverAmountFen,
        });
      }
    }
    const summary = {
      billDate,
      local: {
        finishedCount: finished.length,
        receiverAmountFen: localReceiverAmountFen,
        orderAmountFen: localOrderAmountFen,
      },
      bill: {
        parsed: parsed.parsed,
        detailCount: parsed.detailCount,
        amountFen: parsed.amountFen,
        parseError: parsed.error ?? null,
      },
      differences,
    };
    if (!parsed.parsed) {
      this.logger.warn(`分账账单解析降级 billDate=${billDate}: ${parsed.error}`);
    } else if (differences.length > 0) {
      this.logger.warn(`分账账单核对差异 billDate=${billDate}: ${JSON.stringify(differences)}`);
    }
    return this.prisma.profitSharingBill.update({
      where: { id: bill.id },
      data: parsed.parsed
        ? {
            status: 'CHECKED',
            checkedAt: now,
            summary: summary as any,
            error: differences.length > 0 ? `对账差异 ${differences.length} 项` : null,
          }
        : {
            status: 'DOWNLOADED',
            summary: summary as any,
            error: parsed.error ?? '账单解析失败',
          },
    });
  }

  // ============================================
  // 管理端查询
  // ============================================

  async listOrders(query?: ProfitSharingOrderListQuery) {
    const page = query?.page ?? 1;
    const pageSize = query?.pageSize ?? query?.limit ?? 20;
    const where: Record<string, any> = {};
    if (query?.status) where.status = query.status;
    if (query?.orderNo) where.orderNo = { contains: query.orderNo, mode: 'insensitive' };
    if (query?.outOrderNo) where.outOrderNo = { contains: query.outOrderNo, mode: 'insensitive' };
    if (query?.recordedFrom || query?.recordedTo) {
      where.recordedAt = {
        ...(query.recordedFrom ? { gte: query.recordedFrom } : {}),
        ...(query.recordedTo ? { lte: query.recordedTo } : {}),
      };
    }
    const [items, total] = await Promise.all([
      this.prisma.profitSharingOrder.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { recordedAt: 'desc' },
      }),
      this.prisma.profitSharingOrder.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  async getOrderById(id: string): Promise<any> {
    const record = await this.prisma.profitSharingOrder.findUnique({ where: { id } });
    if (!record) {
      throw new NotFoundBusinessException(
        'ProfitSharingOrder',
        id,
        PROFIT_SHARING_EXEC_ERRORS.ORDER_NOT_FOUND,
      );
    }
    return record;
  }

  async listReturns(query?: ProfitSharingReturnListQuery) {
    const page = query?.page ?? 1;
    const pageSize = query?.pageSize ?? query?.limit ?? 20;
    const where: Record<string, any> = {};
    if (query?.status) where.status = query.status;
    if (query?.beneficiary) where.beneficiary = query.beneficiary;
    if (query?.profitSharingOrderId) where.profitSharingOrderId = query.profitSharingOrderId;
    if (query?.orderId) where.orderId = query.orderId;
    if (query?.outOrderNo) where.outOrderNo = query.outOrderNo;
    if (query?.outReturnNo) where.outReturnNo = query.outReturnNo;
    if (query?.createdFrom || query?.createdTo) {
      where.createdAt = {
        ...(query.createdFrom ? { gte: query.createdFrom } : {}),
        ...(query.createdTo ? { lte: query.createdTo } : {}),
      };
    }
    const [items, total] = await Promise.all([
      this.prisma.profitSharingReturn.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.profitSharingReturn.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  async listBills(query?: ProfitSharingBillListQuery) {
    const page = query?.page ?? 1;
    const pageSize = query?.pageSize ?? query?.limit ?? 20;
    const where: Record<string, any> = {};
    if (query?.status) where.status = query.status;
    if (query?.billType) where.billType = query.billType;
    if (query?.billDateFrom || query?.billDateTo) {
      where.billDate = {
        ...(query.billDateFrom ? { gte: query.billDateFrom } : {}),
        ...(query.billDateTo ? { lte: query.billDateTo } : {}),
      };
    }
    const [items, total] = await Promise.all([
      this.prisma.profitSharingBill.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { billDate: 'desc' },
      }),
      this.prisma.profitSharingBill.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }
}
