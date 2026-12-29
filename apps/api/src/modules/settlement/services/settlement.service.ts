import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import {
  ConflictException,
  NotFoundBusinessException,
  ValidationException,
} from '../../../core/exceptions';
import {
  PROFIT_SHARING_CAP_BPS_DEFAULT,
  PROFIT_SHARING_CAP_BPS_KEY,
  PROFIT_SHARING_FEE_BPS_DEFAULT,
  PROFIT_SHARING_FEE_BPS_KEY,
  PROFIT_SHARING_FEE_BPS_MAX,
  normalizeRuleRates,
  validateRuleRates,
  type CreateProfitSharingRuleInput,
  type GenerateSettlementStatementsInput,
  type ProfitSharingPayeeType,
  type ProfitSharingLedgerListQuery,
  type ProfitSharingLedgerSums,
  type ProfitSharingRuleListQuery,
  type ProfitSharingRuleView,
  type SettleStatementOfflineInput,
  type SettlementStatementListQuery,
  type SettlementStatementView,
  type ToggleProfitSharingRuleInput,
  type UpdateProfitSharingRuleInput,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import {
  ProfitSharingNotifyService,
  type ProfitSharingLedgerNotifyInput,
} from '../../notify/profit-sharing-notify.service';
import {
  calculateProfitSharing,
  type ProfitSharingCalcErrorCode,
  type ProfitSharingRuleLike,
} from './profit-sharing.engine';
import {
  attachLedgerBeneficiaryNames,
  enrichLedgersWithShareStates,
} from './profit-sharing-batch.helpers';

export const PROFIT_SHARING_ERRORS = {
  RULE_NOT_FOUND: 'PROFIT_SHARING_RULE_NOT_FOUND',
  RULE_DUPLICATE: 'PROFIT_SHARING_RULE_DUPLICATE',
  RULE_CAP_EXCEEDED: 'PROFIT_SHARING_RULE_CAP_EXCEEDED',
  LEDGER_NOT_FOUND: 'PROFIT_SHARING_LEDGER_NOT_FOUND',
  STATEMENT_NOT_FOUND: 'SETTLEMENT_STATEMENT_NOT_FOUND',
  CAP_EXCEEDED: 'PROFIT_SHARING_CAP_EXCEEDED',
} as const;

export interface RecordOrderLedgerResult {
  recorded: boolean;
  reason?: 'EXISTS' | 'CAP_EXCEEDED' | 'INVALID_BASE';
  ledger?: Record<string, any>;
  error?: { code: ProfitSharingCalcErrorCode; message: string; details?: Record<string, any> };
}

export type VoidOrderLedgerResult = 'NONE' | 'VOID' | 'SETTLED_OFFLINE';

type RuleRecord = ProfitSharingRuleLike & {
  createdAt?: Date;
  updatedAt?: Date;
  createdById?: string | null;
  updatedById?: string | null;
};

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'P2002'
  );
}

/** 流水输出补齐手续费派生字段：存量流水缺省 fee=0，可分配基数 = 算账基数 - 手续费 */
function withFeeDerivedFields<T extends Record<string, any>>(
  ledger: T,
): T & {
  feeRateBps: number;
  feeAmountFen: number;
  distributableBaseFen: number;
} {
  const feeAmountFen = ledger.feeAmountFen ?? 0;
  return {
    ...ledger,
    feeRateBps: ledger.feeRateBps ?? 0,
    feeAmountFen,
    distributableBaseFen: (ledger.calcBaseFen ?? 0) - feeAmountFen,
  };
}

@Injectable()
export class SettlementService {
  private readonly logger = new Logger(SettlementService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Optional() private readonly profitSharingNotify?: ProfitSharingNotifyService,
  ) {}

  // ============================================
  // 配置 / 规则
  // ============================================

  /** 当前分账上限（bps）：读 SystemSetting PROFIT_SHARING_CAP_BPS，缺省 5000，非法回退默认 */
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

  /** 当前分账手续费率（bps）：读 SystemSetting PROFIT_SHARING_FEE_BPS，缺省 60（0.6%），非法回退默认 */
  getFeeRateBps(): number {
    try {
      const raw = this.settings?.get?.(PROFIT_SHARING_FEE_BPS_KEY);
      if (raw == null || raw === '') return PROFIT_SHARING_FEE_BPS_DEFAULT;
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed < 0) return PROFIT_SHARING_FEE_BPS_DEFAULT;
      return Math.min(Math.floor(parsed), PROFIT_SHARING_FEE_BPS_MAX);
    } catch {
      return PROFIT_SHARING_FEE_BPS_DEFAULT;
    }
  }

  /** 是否开启连锁品牌分账（WX_PAY_BRAND_SHARING_ENABLED，默认 false = 普通服务商分账） */
  private isBrandSharingEnabled(): boolean {
    try {
      const raw = this.settings?.get?.('WX_PAY_BRAND_SHARING_ENABLED');
      if (raw == null) return false;
      const v = String(raw).trim().toLowerCase();
      return v === 'true' || v === '1';
    } catch {
      return false;
    }
  }

  /** 品牌主特约商户号（WX_PAY_SUB_MCH_ID）：用于判定订单收款方是否为品牌户回落 */
  private getBrandSubMchid(): string {
    try {
      return (this.settings?.get?.('WX_PAY_SUB_MCH_ID') || '').trim();
    } catch {
      return '';
    }
  }

  async listRules(query?: ProfitSharingRuleListQuery): Promise<{
    items: RuleRecord[];
    capBps: number;
  }> {
    const where: Record<string, any> = {};
    if (query?.scope) where.scope = query.scope;
    if (query?.enabled !== undefined) where.enabled = query.enabled;
    const items = await this.prisma.profitSharingRule.findMany({
      where,
      orderBy: [{ scope: 'asc' }, { createdAt: 'desc' }],
    });
    return { items: items as RuleRecord[], capBps: this.getCapBps() };
  }

  /**
   * 解析 CATEGORY 规则的分类绑定：
   * - 传 categoryId（新口径）：校验分类存在且未软删；
   * - 只传 category 文本（旧调用方）：按名称查未软删分类，不存在则新建；
   * - 返回 categoryId + 同步的冗余 category 文本。
   */
  private async resolveRuleCategory(input: {
    categoryId?: string | null;
    category?: string | null;
  }): Promise<{ categoryId: string; category: string }> {
    const rawCategoryId = input.categoryId?.trim() ?? '';
    if (rawCategoryId) {
      const row = await this.prisma.productCategory.findFirst({
        where: { id: rawCategoryId, deletedAt: null },
        select: { id: true, name: true },
      });
      if (!row) {
        throw new ValidationException('商品分类不存在');
      }
      return { categoryId: row.id, category: row.name };
    }
    const rawCategoryName = input.category?.trim() ?? '';
    if (!rawCategoryName) {
      throw new ValidationException('CATEGORY 规则必须填写类目');
    }
    const existing = await this.prisma.productCategory.findFirst({
      where: { name: rawCategoryName, deletedAt: null },
      select: { id: true, name: true },
    });
    const row =
      existing ??
      (await this.prisma.productCategory.create({
        data: { name: rawCategoryName, status: 'ACTIVE' },
        select: { id: true, name: true },
      }));
    return { categoryId: row.id, category: row.name };
  }

  private async normalizeRuleFields(input: {
    scope: 'DEFAULT' | 'CATEGORY' | 'PRODUCT';
    categoryId?: string | null;
    category?: string | null;
    productId?: string | null;
    payeeType?: ProfitSharingPayeeType;
    dealerRateBps?: number;
    storeRateBps?: number;
    beauticianRateBps?: number;
    brandRateBps?: number;
    enabled?: boolean;
    effectiveFrom?: Date | null;
    effectiveTo?: Date | null;
  }) {
    const scope = input.scope;
    let categoryId: string | null = null;
    let category: string | null = null;
    if (scope === 'CATEGORY') {
      const resolved = await this.resolveRuleCategory({
        categoryId: input.categoryId,
        category: input.category,
      });
      categoryId = resolved.categoryId;
      category = resolved.category;
    }
    const productId = scope === 'PRODUCT' ? (input.productId?.trim() ?? null) : null;
    if (scope === 'PRODUCT' && !productId) {
      throw new ValidationException('PRODUCT 规则必须填写商品');
    }
    if (scope === 'PRODUCT' && !productId) {
      throw new ValidationException('PRODUCT 规则必须填写商品');
    }
    const payeeType: ProfitSharingPayeeType = input.payeeType === 'STORE' ? 'STORE' : 'BRAND';
    // 口径：收款方那一列（得余款）不参与校验与计算，保存时强制归零（兼容存量非 0 数据）
    const rates = normalizeRuleRates(payeeType, {
      dealerRateBps: input.dealerRateBps ?? 0,
      storeRateBps: input.storeRateBps ?? 0,
      beauticianRateBps: input.beauticianRateBps ?? 0,
      brandRateBps: input.brandRateBps ?? 0,
    });
    const effectiveFrom = input.effectiveFrom ?? null;
    const effectiveTo = input.effectiveTo ?? null;
    if (effectiveFrom && effectiveTo && effectiveFrom > effectiveTo) {
      throw new ValidationException('生效截止时间不能早于起始时间');
    }
    return {
      scope,
      categoryId,
      category,
      productId,
      payeeType,
      ...rates,
      enabled: input.enabled ?? true,
      effectiveFrom,
      effectiveTo,
    };
  }

  private dimensionWhere(
    scope: string,
    categoryId: string | null,
    category: string | null,
    productId: string | null,
  ) {
    if (scope === 'DEFAULT') return { scope: 'DEFAULT' as const, category: null, productId: null };
    if (scope === 'CATEGORY') {
      // 新口径唯一维度 = categoryId；历史未迁移（categoryId 为空）规则按文本兜底
      return categoryId
        ? { scope: 'CATEGORY' as const, categoryId, productId: null }
        : { scope: 'CATEGORY' as const, category: category ?? null, productId: null };
    }
    return { scope: 'PRODUCT' as const, category: null, productId };
  }

  /**
   * 保存规则前校验：维度唯一 + 比例与上限（与算账引擎共用 validateRuleRates 同一口径）：
   *   - 收款方列（BRAND → brandRateBps / STORE → storeRateBps）不参与校验；
   *   - 其余各列 ≤ min(cap, 5000)；
   *   - 非余款方合计 ≤ cap（BRAND → dealer+store+beautician；STORE → brand+dealer+beautician）。
   * cap 取 SystemSetting PROFIT_SHARING_CAP_BPS（默认 5000）。
   */
  private async validateRuleBeforeSave(
    input: {
      scope: 'DEFAULT' | 'CATEGORY' | 'PRODUCT';
      categoryId: string | null;
      category: string | null;
      productId: string | null;
      payeeType: ProfitSharingPayeeType;
      dealerRateBps: number;
      storeRateBps: number;
      beauticianRateBps: number;
      brandRateBps: number;
      enabled: boolean;
    },
    excludeId?: string,
  ): Promise<void> {
    if (input.payeeType === 'STORE' && !this.isBrandSharingEnabled()) {
      throw new ValidationException(
        '门店收款（payeeType=STORE）仅支持连锁品牌分账：当前为普通服务商分账模式，需开启连锁品牌分账（WX_PAY_BRAND_SHARING_ENABLED=true）后才能保存 STORE 规则，请改用品牌收款',
      );
    }
    const capBps = this.getCapBps();
    const rateIssue = validateRuleRates(input.payeeType, input, capBps);
    if (rateIssue) {
      throw new ValidationException(rateIssue.message, rateIssue.details);
    }

    const dimension = this.dimensionWhere(
      input.scope,
      input.categoryId,
      input.category,
      input.productId,
    );
    const duplicate = await this.prisma.profitSharingRule.findFirst({
      where: {
        ...dimension,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException(
        '该维度已存在规则，请直接编辑',
        PROFIT_SHARING_ERRORS.RULE_DUPLICATE,
      );
    }
  }

  async createRule(input: CreateProfitSharingRuleInput, operatorId?: string | null) {
    const normalized = await this.normalizeRuleFields(input);
    await this.validateRuleBeforeSave(normalized);
    try {
      return await this.prisma.profitSharingRule.create({
        data: {
          ...normalized,
          createdById: operatorId ?? null,
          updatedById: operatorId ?? null,
        },
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ConflictException(
          '该维度已存在规则，请直接编辑',
          PROFIT_SHARING_ERRORS.RULE_DUPLICATE,
        );
      }
      throw err;
    }
  }

  async updateRule(input: UpdateProfitSharingRuleInput, operatorId?: string | null) {
    const existing = await this.prisma.profitSharingRule.findUnique({ where: { id: input.id } });
    if (!existing) {
      throw new NotFoundBusinessException(
        'ProfitSharingRule',
        input.id,
        PROFIT_SHARING_ERRORS.RULE_NOT_FOUND,
      );
    }
    const normalized = await this.normalizeRuleFields({
      ...input,
      enabled: input.enabled ?? (existing as { enabled?: boolean }).enabled ?? true,
    });
    await this.validateRuleBeforeSave(normalized, input.id);
    try {
      return await this.prisma.profitSharingRule.update({
        where: { id: input.id },
        data: {
          ...normalized,
          updatedById: operatorId ?? null,
        },
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ConflictException(
          '该维度已存在规则，请直接编辑',
          PROFIT_SHARING_ERRORS.RULE_DUPLICATE,
        );
      }
      throw err;
    }
  }

  async toggleRule(input: ToggleProfitSharingRuleInput) {
    const existing = await this.prisma.profitSharingRule.findUnique({ where: { id: input.id } });
    if (!existing) {
      throw new NotFoundBusinessException(
        'ProfitSharingRule',
        input.id,
        PROFIT_SHARING_ERRORS.RULE_NOT_FOUND,
      );
    }
    if (input.enabled) {
      const row = existing as unknown as {
        scope: 'DEFAULT' | 'CATEGORY' | 'PRODUCT';
        categoryId?: string | null;
        category: string | null;
        productId: string | null;
        payeeType?: ProfitSharingPayeeType | null;
        dealerRateBps: number;
        storeRateBps: number;
        beauticianRateBps: number;
        brandRateBps: number;
      };
      const payeeType: ProfitSharingPayeeType = row.payeeType === 'STORE' ? 'STORE' : 'BRAND';
      await this.validateRuleBeforeSave(
        {
          scope: row.scope,
          categoryId: row.scope === 'CATEGORY' ? (row.categoryId ?? null) : null,
          category: row.scope === 'CATEGORY' ? row.category : null,
          productId: row.scope === 'PRODUCT' ? row.productId : null,
          payeeType,
          ...normalizeRuleRates(payeeType, row),
          enabled: true,
        },
        input.id,
      );
    }
    return this.prisma.profitSharingRule.update({
      where: { id: input.id },
      data: { enabled: input.enabled },
    });
  }

  // ============================================
  // 记账生成（幂等单入口）
  // ============================================

  /**
   * 幂等落账：orderId 已有流水直接返回；否则解析订单归属快照/商品/到店券凭证，
   * 调纯函数算账并写入 ProfitSharingLedger。超上限不抛错，返回 CAP_EXCEEDED 供调用方告警；
   * 调用方负责 try/catch（recordForOrderSafe 已兜底），不得回滚订单完成事务。
   */
  async recordForOrderInTx(
    tx: Prisma.TransactionClient,
    orderId: string,
  ): Promise<RecordOrderLedgerResult> {
    const existing = await tx.profitSharingLedger.findUnique({ where: { orderId } });
    if (existing) {
      return { recorded: false, reason: 'EXISTS', ledger: existing as Record<string, any> };
    }

    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: {
        product: { select: { id: true, category: true, categoryId: true } },
        items: {
          take: 1,
          select: {
            productId: true,
            product: { select: { id: true, category: true, categoryId: true } },
          },
        },
        settlementRecord: { select: { amountFen: true } },
      },
    });
    if (!order) {
      throw new NotFoundBusinessException('Order', orderId);
    }

    // 0 元普通订单（含抵扣券 0 元免兑、兑换卡、纯积分单）跳过分账记账，
    // 避免产生金额全 0 的 PENDING 流水；到店券单（STORE_COUPON）按 StoreSettlementRecord.amountFen 算账不受影响
    if (order.source !== 'STORE_COUPON' && order.totalAmountFen <= 0) {
      return { recorded: false, reason: 'INVALID_BASE' };
    }

    const rules = (await tx.profitSharingRule.findMany({
      where: { enabled: true },
    })) as unknown as ProfitSharingRuleLike[];

    const productId = order.productId ?? order.items?.[0]?.productId ?? null;
    const productCategoryId =
      order.product?.categoryId ?? order.items?.[0]?.product?.categoryId ?? null;
    const productCategory = order.product?.category ?? order.items?.[0]?.product?.category ?? null;

    // 门店 + 门店商户解析（判定 payeeType 与直营标记；失败按品牌收款回落、不阻塞记账）
    let storeId: string | null = order.attributionStoreId ?? null;
    let storeMerchantId: string | null = null;
    let storeMerchantSubMchid: string | null = null;
    let storeIsDirectOperated = false;
    try {
      const storeExternalId = order.storeExternalId ?? null;
      const store =
        order.attributionStoreId != null
          ? await tx.store.findUnique({
              where: { id: order.attributionStoreId },
              select: { id: true },
            })
          : storeExternalId != null
            ? await tx.store.findUnique({
                where: { externalId: storeExternalId },
                select: { id: true },
              })
            : null;
      if (store) {
        storeId = storeId ?? store.id;
        const merchant = await tx.merchant.findUnique({
          where: { storeId: store.id },
          select: { id: true, subMchid: true, isDirectOperated: true },
        });
        storeMerchantId = merchant?.id ?? null;
        storeMerchantSubMchid = merchant?.subMchid ?? null;
        storeIsDirectOperated = merchant?.isDirectOperated === true;
      }
    } catch (err) {
      this.logger.warn(
        `分账流水门店/商户解析失败（按品牌收款回落、外键留 null）order=${order.orderNo}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    // 收款方语义：订单快照 = 归属门店独立主体商户号（非直营、非品牌户）→ STORE，否则 BRAND
    const orderPaySubMchid = (order.paySubMchid ?? '').trim();
    const storeSubMchid = (storeMerchantSubMchid ?? '').trim();
    const brandSubMchid = this.getBrandSubMchid();
    const payeeType: ProfitSharingPayeeType =
      orderPaySubMchid.length > 0 &&
      storeSubMchid.length > 0 &&
      orderPaySubMchid === storeSubMchid &&
      !storeIsDirectOperated &&
      orderPaySubMchid !== brandSubMchid
        ? 'STORE'
        : 'BRAND';

    const calc = calculateProfitSharing(
      {
        source: order.source,
        totalAmountFen: order.totalAmountFen,
        attribution: {
          attributionStoreId: order.attributionStoreId ?? null,
          storeExternalId: order.storeExternalId ?? null,
          dealerExternalId: order.dealerExternalId ?? null,
          beauticianExternalId: order.beauticianExternalId ?? null,
          storeIsDirectOperated,
        },
        productId,
        productCategoryId,
        productCategory,
        storeSettlementAmountFen: order.settlementRecord?.amountFen ?? null,
        payeeType,
        feeRateBps: this.getFeeRateBps(),
      },
      rules,
      this.getCapBps(),
    );

    if (!calc.ok) {
      const error = calc.error!;
      const reason = error.code === 'CAP_EXCEEDED' ? 'CAP_EXCEEDED' : 'INVALID_BASE';
      return { recorded: false, reason, error };
    }

    // 规则声明收款主体与实际收款主体不一致（如规则 STORE 但门店无独立商户号回落品牌）：按实际执行并留痕
    const declaredPayeeType = calc.result!.ruleSnapshot.declaredPayeeType ?? null;
    if (declaredPayeeType && declaredPayeeType !== payeeType) {
      this.logger.warn(
        `分账规则声明收款主体与实际不一致（按实际 ${payeeType} 口径算账）order=${order.orderNo} declared=${declaredPayeeType} actual=${payeeType}`,
      );
    }

    // 本地外键解析（失败不阻塞记账：字段留 null）
    let dealerId: string | null = null;
    let dealerMerchantId: string | null = null;
    try {
      const dealerExternalId = order.dealerExternalId ?? null;
      if (dealerExternalId != null) {
        const dealer = await tx.dealer.findUnique({
          where: { externalId: dealerExternalId },
          select: { id: true },
        });
        if (dealer) {
          dealerId = dealer.id;
          const merchant = await tx.merchant.findUnique({
            where: { dealerId: dealer.id },
            select: { id: true },
          });
          dealerMerchantId = merchant?.id ?? null;
        }
      }
    } catch (err) {
      this.logger.warn(
        `分账流水本地外键解析失败（留 null 不阻塞）order=${order.orderNo}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    const result = calc.result!;
    const data: Prisma.ProfitSharingLedgerUncheckedCreateInput = {
      orderId: order.id,
      orderNo: order.orderNo,
      source: order.source,
      payeeType: result.payeeType,
      calcBaseFen: result.calcBaseFen,
      feeRateBps: result.feeRateBps,
      feeAmountFen: result.feeAmountFen,
      dealerRateBps: result.dealerRateBps,
      dealerAmountFen: result.dealerAmountFen,
      storeRateBps: result.storeRateBps,
      storeAmountFen: result.storeAmountFen,
      beauticianRateBps: result.beauticianRateBps,
      beauticianAmountFen: result.beauticianAmountFen,
      brandAmountFen: result.brandAmountFen,
      dealerExternalId: order.dealerExternalId ?? null,
      storeExternalId: order.storeExternalId ?? null,
      beauticianExternalId: order.beauticianExternalId ?? null,
      storeId,
      dealerId,
      dealerMerchantId,
      storeMerchantId,
      status: 'PENDING',
      ruleSnapshot: result.ruleSnapshot as unknown as Prisma.InputJsonValue,
    };

    try {
      const ledger = await tx.profitSharingLedger.create({ data });
      return { recorded: true, ledger: ledger as Record<string, any> };
    } catch (err) {
      // 并发双写：唯一键兜底 → 返回已有流水（幂等）
      if (isUniqueConstraintError(err)) {
        const raced = await tx.profitSharingLedger.findUnique({ where: { orderId } });
        if (raced)
          return { recorded: false, reason: 'EXISTS', ledger: raced as Record<string, any> };
      }
      throw err;
    }
  }

  /**
   * 记账流水新建后派发企微分账通知（内部全量 try/catch，绝不抛出）。
   * 供 recordForOrderSafe 与到店券核销事务外触发点调用。
   */
  async notifyLedgerRecordedSafe(ledger: ProfitSharingLedgerNotifyInput): Promise<void> {
    try {
      await this.profitSharingNotify?.notifyLedgerRecorded(ledger);
    } catch (err) {
      this.logger.warn(
        `分账记账通知触发失败（不影响记账）ledger=${ledger?.id ?? ''} order=${ledger?.orderNo ?? ''}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * 订单完成旁路记账入口：独立事务 + 全量兜底（失败仅告警，绝不阻塞订单完成）。
   * 超上限返回 CAP_EXCEEDED 并记录告警日志。
   */
  async recordForOrderSafe(
    orderId: string,
    context = 'order-completed',
  ): Promise<RecordOrderLedgerResult | null> {
    try {
      const res = await this.prisma.$transaction((tx) => this.recordForOrderInTx(tx, orderId));
      if (!res.recorded && res.reason === 'CAP_EXCEEDED') {
        this.logger.warn(
          `[${context}] 分账记账拒绝（超上限）order=${orderId}: ${res.error?.message ?? ''}`,
        );
      }
      // 仅新建流水且非补记时通知（补记历史单不轰炸）
      if (res.recorded && context !== 'backfill' && res.ledger) {
        await this.notifyLedgerRecordedSafe(
          res.ledger as unknown as ProfitSharingLedgerNotifyInput,
        );
      }
      return res;
    } catch (err) {
      this.logger.warn(
        `[${context}] 分账记账失败（不阻塞订单完成，留待补记）order=${orderId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  }

  /**
   * 全额退款作废：PENDING → VOID；SETTLED_OFFLINE 不自动冲销（记告警日志）。
   * 在退款事务内调用，内部吞错，不影响主流程。
   */
  async voidForOrderFullRefundInTx(
    tx: Prisma.TransactionClient,
    orderId: string,
  ): Promise<VoidOrderLedgerResult> {
    try {
      const ledger = await tx.profitSharingLedger.findUnique({ where: { orderId } });
      if (!ledger) return 'NONE';
      if (ledger.status === 'VOID') return 'VOID';
      if (ledger.status === 'SETTLED_OFFLINE') {
        this.logger.warn(
          `订单 ${ledger.orderNo} 分账流水已线下结算（SETTLED_OFFLINE），全额退款不自动冲销，请管理员线下处理`,
        );
        return 'SETTLED_OFFLINE';
      }
      await tx.profitSharingLedger.update({
        where: { orderId },
        data: { status: 'VOID', settleNote: '全额退款自动作废' },
      });
      this.logger.log(`订单 ${ledger.orderNo} 全额退款，分账流水已置 VOID`);
      return 'VOID';
    } catch (err) {
      this.logger.warn(
        `订单 ${orderId} 退款作废分账流水失败（不阻塞退款）: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return 'NONE';
    }
  }

  // ============================================
  // 管理查询：流水
  // ============================================

  private buildLedgerWhere(query?: ProfitSharingLedgerListQuery) {
    const where: Record<string, any> = {};
    if (!query) return where;
    if (query.recordedFrom || query.recordedTo) {
      where.recordedAt = {
        ...(query.recordedFrom ? { gte: query.recordedFrom } : {}),
        ...(query.recordedTo ? { lte: query.recordedTo } : {}),
      };
    }
    if (query.status) where.status = query.status;
    if (query.source) where.source = query.source;
    if (query.dealerExternalId != null) where.dealerExternalId = query.dealerExternalId;
    if (query.storeExternalId != null) where.storeExternalId = query.storeExternalId;
    if (query.beauticianExternalId != null) where.beauticianExternalId = query.beauticianExternalId;
    if (query.storeId) where.storeId = query.storeId;
    if (query.orderNo) where.orderNo = { contains: query.orderNo, mode: 'insensitive' };
    if (query.payeeType) where.payeeType = query.payeeType;
    return where;
  }

  async listLedgers(query?: ProfitSharingLedgerListQuery) {
    const page = query?.page ?? 1;
    const pageSize = query?.pageSize ?? query?.limit ?? 20;
    const skip = (page - 1) * pageSize;
    const where = this.buildLedgerWhere(query);

    const [items, total] = await Promise.all([
      this.prisma.profitSharingLedger.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { recordedAt: 'desc' },
      }),
      this.prisma.profitSharingLedger.count({ where }),
    ]);

    const sums: ProfitSharingLedgerSums = await this.aggregateLedgerSums(where);
    const enrichedItems = await enrichLedgersWithShareStates(this.prisma, items);
    return {
      items: enrichedItems.map((item: any) => withFeeDerivedFields(item)),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
      sums,
    };
  }

  private async aggregateLedgerSums(where: Record<string, any>): Promise<ProfitSharingLedgerSums> {
    const empty: ProfitSharingLedgerSums = {
      totalCalcBaseFen: 0,
      totalDealerAmountFen: 0,
      totalStoreAmountFen: 0,
      totalBeauticianAmountFen: 0,
      totalBrandAmountFen: 0,
      pendingCount: 0,
    };
    if (where.status === 'VOID') return empty;

    const sumWhere = {
      ...where,
      status: where.status ?? { not: 'VOID' },
    };
    const [agg, pendingCount] = await Promise.all([
      this.prisma.profitSharingLedger.aggregate({
        where: sumWhere,
        _sum: {
          calcBaseFen: true,
          dealerAmountFen: true,
          storeAmountFen: true,
          beauticianAmountFen: true,
          brandAmountFen: true,
        },
      }),
      this.prisma.profitSharingLedger.count({ where: { ...where, status: 'PENDING' } }),
    ]);
    return {
      totalCalcBaseFen: agg._sum.calcBaseFen ?? 0,
      totalDealerAmountFen: agg._sum.dealerAmountFen ?? 0,
      totalStoreAmountFen: agg._sum.storeAmountFen ?? 0,
      totalBeauticianAmountFen: agg._sum.beauticianAmountFen ?? 0,
      totalBrandAmountFen: agg._sum.brandAmountFen ?? 0,
      pendingCount,
    };
  }

  async getLedger(id: string) {
    const ledger = await this.prisma.profitSharingLedger.findUnique({ where: { id } });
    if (!ledger) {
      throw new NotFoundBusinessException(
        'ProfitSharingLedger',
        id,
        PROFIT_SHARING_ERRORS.LEDGER_NOT_FOUND,
      );
    }
    const [enriched] = await enrichLedgersWithShareStates(this.prisma, [ledger]);
    const [withNames] = await attachLedgerBeneficiaryNames(this.prisma, [enriched]);
    return withFeeDerivedFields(withNames);
  }

  async exportLedgers(query?: ProfitSharingLedgerListQuery) {
    const where = this.buildLedgerWhere(query);
    const rows = await this.prisma.profitSharingLedger.findMany({
      where,
      orderBy: { recordedAt: 'desc' },
      take: 10000,
    });
    const namedRows = await attachLedgerBeneficiaryNames(this.prisma, rows);
    return {
      rows: namedRows.map((row) => ({
        orderNo: row.orderNo,
        recordedAt: row.recordedAt,
        source: row.source,
        calcBaseFen: row.calcBaseFen,
        feeRateBps: row.feeRateBps ?? 0,
        feeAmountFen: row.feeAmountFen ?? 0,
        distributableBaseFen: row.calcBaseFen - (row.feeAmountFen ?? 0),
        dealerRateBps: row.dealerRateBps,
        dealerAmountFen: row.dealerAmountFen,
        storeRateBps: row.storeRateBps,
        storeAmountFen: row.storeAmountFen,
        beauticianRateBps: row.beauticianRateBps,
        beauticianAmountFen: row.beauticianAmountFen,
        brandAmountFen: row.brandAmountFen,
        dealerExternalId: row.dealerExternalId,
        dealerName: row.dealerName,
        storeExternalId: row.storeExternalId,
        storeName: row.storeName,
        beauticianExternalId: row.beauticianExternalId,
        beauticianName: row.beauticianName,
        storeId: row.storeId,
        status: row.status,
        settledAt: row.settledAt,
        settledBy: row.settledBy,
        settleNote: row.settleNote,
      })),
    };
  }

  // ============================================
  // 对账单
  // ============================================

  async generateStatements(input: GenerateSettlementStatementsInput) {
    const { periodStart, periodEnd, beneficiaryType } = input;
    if (periodStart >= periodEnd) {
      throw new ValidationException('对账周期结束时间必须晚于开始时间');
    }

    const ledgers = await this.prisma.profitSharingLedger.findMany({
      where: {
        recordedAt: { gte: periodStart, lt: periodEnd },
        status: { not: 'VOID' },
      },
    });

    interface AggregateRow {
      beneficiaryType: 'DEALER' | 'STORE' | 'BEAUTICIAN';
      beneficiaryKey: string;
      beneficiaryName: string;
      orderCount: number;
      totalBaseFen: number;
      totalAmountFen: number;
    }
    const aggregates = new Map<string, AggregateRow>();
    const keyOf = (type: string, key: string) => `${type}:${key}`;

    for (const ledger of ledgers) {
      if (!beneficiaryType || beneficiaryType === 'DEALER') {
        if (ledger.dealerExternalId != null && ledger.dealerAmountFen > 0) {
          const key = String(ledger.dealerExternalId);
          const mapKey = keyOf('DEALER', key);
          const agg =
            aggregates.get(mapKey) ??
            ({
              beneficiaryType: 'DEALER' as const,
              beneficiaryKey: key,
              beneficiaryName: key,
              orderCount: 0,
              totalBaseFen: 0,
              totalAmountFen: 0,
            } satisfies AggregateRow);
          agg.orderCount += 1;
          agg.totalBaseFen += ledger.calcBaseFen;
          agg.totalAmountFen += ledger.dealerAmountFen;
          aggregates.set(mapKey, agg);
        }
      }
      if (!beneficiaryType || beneficiaryType === 'STORE') {
        const storeKey =
          ledger.storeId ??
          (ledger.storeExternalId != null ? String(ledger.storeExternalId) : null);
        if (storeKey && ledger.storeAmountFen > 0) {
          const mapKey = keyOf('STORE', storeKey);
          const agg =
            aggregates.get(mapKey) ??
            ({
              beneficiaryType: 'STORE' as const,
              beneficiaryKey: storeKey,
              beneficiaryName: storeKey,
              orderCount: 0,
              totalBaseFen: 0,
              totalAmountFen: 0,
            } satisfies AggregateRow);
          agg.orderCount += 1;
          agg.totalBaseFen += ledger.calcBaseFen;
          agg.totalAmountFen += ledger.storeAmountFen;
          aggregates.set(mapKey, agg);
        }
      }
      if (!beneficiaryType || beneficiaryType === 'BEAUTICIAN') {
        if (ledger.beauticianExternalId != null && ledger.beauticianAmountFen > 0) {
          const key = String(ledger.beauticianExternalId);
          const mapKey = keyOf('BEAUTICIAN', key);
          const agg =
            aggregates.get(mapKey) ??
            ({
              beneficiaryType: 'BEAUTICIAN' as const,
              beneficiaryKey: key,
              beneficiaryName: key,
              orderCount: 0,
              totalBaseFen: 0,
              totalAmountFen: 0,
            } satisfies AggregateRow);
          agg.orderCount += 1;
          agg.totalBaseFen += ledger.calcBaseFen;
          agg.totalAmountFen += ledger.beauticianAmountFen;
          aggregates.set(mapKey, agg);
        }
      }
    }

    // 受益方名称快照（解析不到回落 key）
    const dealerKeys = [...aggregates.values()]
      .filter((a) => a.beneficiaryType === 'DEALER')
      .map((a) => Number(a.beneficiaryKey))
      .filter((n) => Number.isInteger(n));
    const storeKeyStrings = [...aggregates.values()]
      .filter((a) => a.beneficiaryType === 'STORE')
      .map((a) => a.beneficiaryKey);

    if (dealerKeys.length > 0) {
      const dealers = await this.prisma.dealer.findMany({
        where: { externalId: { in: dealerKeys } },
        select: { externalId: true, name: true },
      });
      const nameMap = new Map(dealers.map((d) => [String(d.externalId), d.name]));
      for (const agg of aggregates.values()) {
        if (agg.beneficiaryType === 'DEALER' && nameMap.has(agg.beneficiaryKey)) {
          agg.beneficiaryName = nameMap.get(agg.beneficiaryKey)!;
        }
      }
    }
    if (storeKeyStrings.length > 0) {
      const numericKeys = storeKeyStrings.filter((k) => /^\d+$/.test(k)).map((k) => Number(k));
      const stores = await this.prisma.store.findMany({
        where: {
          OR: [
            { id: { in: storeKeyStrings } },
            ...(numericKeys.length > 0 ? [{ externalId: { in: numericKeys } }] : []),
          ],
        },
        select: { id: true, externalId: true, name: true },
      });
      const byId = new Map(stores.map((s) => [s.id, s.name]));
      const byExt = new Map(
        stores.filter((s) => s.externalId != null).map((s) => [String(s.externalId), s.name]),
      );
      for (const agg of aggregates.values()) {
        if (agg.beneficiaryType === 'STORE') {
          const name = byId.get(agg.beneficiaryKey) ?? byExt.get(agg.beneficiaryKey);
          if (name) agg.beneficiaryName = name;
        }
      }
    }

    const beauticianKeys = [...aggregates.values()]
      .filter((a) => a.beneficiaryType === 'BEAUTICIAN')
      .map((a) => a.beneficiaryKey);
    if (beauticianKeys.length > 0) {
      const numericBeauticianKeys = beauticianKeys
        .filter((k) => /^\d+$/.test(k))
        .map((k) => Number(k));
      const staffs = await this.prisma.storeStaff.findMany({
        where: { externalId: { in: numericBeauticianKeys } },
        select: { externalId: true, name: true },
      });
      const nameMap = new Map(staffs.map((s) => [String(s.externalId), s.name]));
      const unresolved = beauticianKeys.filter((k) => !nameMap.has(k));
      if (unresolved.length > 0) {
        const unresolvedNumeric = unresolved.filter((k) => /^\d+$/.test(k)).map((k) => Number(k));
        if (unresolvedNumeric.length > 0) {
          const accounts = await this.prisma.staffAccount.findMany({
            where: {
              OR: unresolvedNumeric.flatMap((extId) => [
                { staffExtId: extId },
                { identities: { array_contains: { type: 'expert', extId } } },
              ]),
            },
            select: { staffExtId: true, name: true, identities: true },
          });
          for (const account of accounts) {
            const idents = Array.isArray(account.identities) ? account.identities : [];
            for (const ident of idents) {
              const parsed = ident as { type?: unknown; extId?: unknown } | null;
              if (
                parsed &&
                parsed.type === 'expert' &&
                typeof parsed.extId === 'number' &&
                !nameMap.has(String(parsed.extId))
              ) {
                nameMap.set(String(parsed.extId), account.name);
              }
            }
            const extKey = String(account.staffExtId);
            if (!nameMap.has(extKey)) nameMap.set(extKey, account.name);
          }
        }
      }
      for (const agg of aggregates.values()) {
        if (agg.beneficiaryType === 'BEAUTICIAN' && nameMap.has(agg.beneficiaryKey)) {
          agg.beneficiaryName = nameMap.get(agg.beneficiaryKey)!;
        }
      }
    }

    const rows: SettlementStatementView[] = [];
    for (const agg of aggregates.values()) {
      const row = await this.prisma.settlementStatement.upsert({
        where: {
          beneficiaryType_beneficiaryKey_periodStart_periodEnd: {
            beneficiaryType: agg.beneficiaryType,
            beneficiaryKey: agg.beneficiaryKey,
            periodStart,
            periodEnd,
          },
        },
        create: {
          beneficiaryType: agg.beneficiaryType,
          beneficiaryKey: agg.beneficiaryKey,
          beneficiaryName: agg.beneficiaryName,
          periodStart,
          periodEnd,
          orderCount: agg.orderCount,
          totalBaseFen: agg.totalBaseFen,
          totalAmountFen: agg.totalAmountFen,
          status: 'PENDING',
        },
        update: {
          beneficiaryName: agg.beneficiaryName,
          orderCount: agg.orderCount,
          totalBaseFen: agg.totalBaseFen,
          totalAmountFen: agg.totalAmountFen,
        },
      });
      rows.push(row as unknown as SettlementStatementView);
    }

    return {
      periodStart,
      periodEnd,
      generated: rows.length,
      items: rows,
    };
  }

  private buildStatementWhere(query?: SettlementStatementListQuery) {
    const where: Record<string, any> = {};
    if (!query) return where;
    if (query.beneficiaryType) where.beneficiaryType = query.beneficiaryType;
    if (query.beneficiaryKey) where.beneficiaryKey = query.beneficiaryKey;
    if (query.status) where.status = query.status;
    if (query.periodStartFrom) where.periodStart = { gte: query.periodStartFrom };
    if (query.periodEndTo) where.periodEnd = { lte: query.periodEndTo };
    return where;
  }

  async listStatements(query?: SettlementStatementListQuery) {
    const page = query?.page ?? 1;
    const pageSize = query?.pageSize ?? query?.limit ?? 20;
    const skip = (page - 1) * pageSize;
    const where = this.buildStatementWhere(query);
    const [items, total] = await Promise.all([
      this.prisma.settlementStatement.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [{ periodStart: 'desc' }, { beneficiaryType: 'asc' }, { beneficiaryKey: 'asc' }],
      }),
      this.prisma.settlementStatement.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  private buildStatementLedgerWhere(statement: {
    beneficiaryType: 'DEALER' | 'STORE' | 'BEAUTICIAN';
    beneficiaryKey: string;
    periodStart: Date;
    periodEnd: Date;
  }) {
    if (statement.beneficiaryType === 'BEAUTICIAN') {
      if (!/^-?\d+$/.test(statement.beneficiaryKey)) {
        return { impossible: true } as Record<string, any>;
      }
      return {
        beauticianExternalId: Number(statement.beneficiaryKey),
        beauticianAmountFen: { gt: 0 },
        recordedAt: { gte: statement.periodStart, lt: statement.periodEnd },
        status: { not: 'VOID' },
      };
    }
    if (statement.beneficiaryType === 'DEALER') {
      if (!/^-?\d+$/.test(statement.beneficiaryKey)) {
        return { impossible: true } as Record<string, any>;
      }
      return {
        dealerExternalId: Number(statement.beneficiaryKey),
        dealerAmountFen: { gt: 0 },
        recordedAt: { gte: statement.periodStart, lt: statement.periodEnd },
        status: { not: 'VOID' },
      };
    }
    const storeConditions: Record<string, any>[] = [{ storeId: statement.beneficiaryKey }];
    if (/^\d+$/.test(statement.beneficiaryKey)) {
      storeConditions.push({
        storeId: null,
        storeExternalId: Number(statement.beneficiaryKey),
      });
    }
    return {
      OR: storeConditions,
      storeAmountFen: { gt: 0 },
      recordedAt: { gte: statement.periodStart, lt: statement.periodEnd },
      status: { not: 'VOID' },
    };
  }

  async getStatementDetail(statementId: string) {
    const statement = await this.prisma.settlementStatement.findUnique({
      where: { id: statementId },
    });
    if (!statement) {
      throw new NotFoundBusinessException(
        'SettlementStatement',
        statementId,
        PROFIT_SHARING_ERRORS.STATEMENT_NOT_FOUND,
      );
    }
    const ledgerWhere = this.buildStatementLedgerWhere(
      statement as unknown as {
        beneficiaryType: 'DEALER' | 'STORE' | 'BEAUTICIAN';
        beneficiaryKey: string;
        periodStart: Date;
        periodEnd: Date;
      },
    );
    const items = ledgerWhere.impossible
      ? []
      : await this.prisma.profitSharingLedger.findMany({
          where: ledgerWhere,
          orderBy: { recordedAt: 'asc' },
        });
    return { statement, items };
  }

  /** 线下结算登记：周期内该受益方 PENDING 流水批量置 SETTLED_OFFLINE，对账单同步 */
  async settleStatementOffline(input: SettleStatementOfflineInput, operatorId?: string | null) {
    const statement = await this.prisma.settlementStatement.findUnique({
      where: { id: input.statementId },
    });
    if (!statement) {
      throw new NotFoundBusinessException(
        'SettlementStatement',
        input.statementId,
        PROFIT_SHARING_ERRORS.STATEMENT_NOT_FOUND,
      );
    }
    const now = new Date();
    const settledBy = operatorId ?? null;
    const settleNote = input.settleNote?.trim() ? input.settleNote.trim() : null;
    const ledgerWhere = this.buildStatementLedgerWhere(
      statement as unknown as {
        beneficiaryType: 'DEALER' | 'STORE' | 'BEAUTICIAN';
        beneficiaryKey: string;
        periodStart: Date;
        periodEnd: Date;
      },
    );

    return this.prisma.$transaction(async (tx) => {
      const settledCount = ledgerWhere.impossible
        ? 0
        : (
            await tx.profitSharingLedger.updateMany({
              where: { ...ledgerWhere, status: 'PENDING' },
              data: {
                status: 'SETTLED_OFFLINE',
                settledAt: now,
                settledBy,
                settleNote,
              },
            })
          ).count;

      const updatedStatement = await tx.settlementStatement.update({
        where: { id: statement.id },
        data: {
          status: 'SETTLED_OFFLINE',
          settledAt: now,
          settledBy,
          settleNote,
        },
      });
      return { statement: updatedStatement, settledCount };
    });
  }

  async exportStatements(query?: SettlementStatementListQuery) {
    const where = this.buildStatementWhere(query);
    const rows = await this.prisma.settlementStatement.findMany({
      where,
      orderBy: [{ periodStart: 'desc' }, { beneficiaryType: 'asc' }, { beneficiaryKey: 'asc' }],
      take: 10000,
    });
    return {
      rows: rows.map((row) => ({
        beneficiaryType: row.beneficiaryType,
        beneficiaryKey: row.beneficiaryKey,
        beneficiaryName: row.beneficiaryName,
        periodStart: row.periodStart,
        periodEnd: row.periodEnd,
        orderCount: row.orderCount,
        totalBaseFen: row.totalBaseFen,
        totalAmountFen: row.totalAmountFen,
        status: row.status,
        settledAt: row.settledAt,
        settledBy: row.settledBy,
        settleNote: row.settleNote,
      })),
    };
  }

  // ============================================
  // 补记：历史已 COMPLETED 且带归属快照、尚无流水的订单幂等补账
  // ============================================

  async backfillCompletedOrders() {
    const orders = await this.prisma.order.findMany({
      where: {
        status: 'COMPLETED',
        OR: [
          { attributionStoreId: { not: null } },
          { storeExternalId: { not: null } },
          { dealerExternalId: { not: null } },
          { beauticianExternalId: { not: null } },
        ],
      },
      select: { id: true },
      orderBy: { updatedAt: 'asc' },
      take: 2000,
    });
    if (orders.length === 0) {
      return { scanned: 0, recorded: 0, skipped: 0, failed: 0, capBlocked: 0 };
    }
    const existing = await this.prisma.profitSharingLedger.findMany({
      where: { orderId: { in: orders.map((o) => o.id) } },
      select: { orderId: true },
    });
    const recordedOrderIds = new Set(existing.map((row) => row.orderId));

    let recorded = 0;
    let skipped = 0;
    let failed = 0;
    let capBlocked = 0;
    for (const order of orders) {
      if (recordedOrderIds.has(order.id)) {
        skipped += 1;
        continue;
      }
      const result = await this.recordForOrderSafe(order.id, 'backfill');
      if (result?.recorded) recorded += 1;
      else if (result?.reason === 'EXISTS') skipped += 1;
      else if (result?.reason === 'CAP_EXCEEDED') {
        capBlocked += 1;
        failed += 1;
      } else failed += 1;
    }
    return { scanned: orders.length, recorded, skipped, failed, capBlocked };
  }
}
