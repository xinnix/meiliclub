import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  ConflictException,
  NotFoundBusinessException,
  ValidationException,
} from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  BATCH_BENEFICIARY_TYPES,
  deriveLedgerShareStates,
  extractPositiveShares,
  formatBatchDate,
  isLedgerFullySettled,
  loadItemsWithBatchesForLedgers,
  loadOrderStatusMapForLedgers,
  shareAmountOf,
  shareKeyOf,
  toIsoString,
  toStringArray,
  type BatchItemLike,
  type BatchLike,
} from './profit-sharing-batch.helpers';
import type {
  CancelSettlementBatchInput,
  CreateSettlementBatchInput,
  PreviewSettlementBatchInput,
  ProfitSharingBatchBeneficiary,
  ProfitSharingBatchDetail,
  ProfitSharingBatchItemView,
  ProfitSharingBatchStatus,
  ProfitSharingBatchView,
  ReleaseSettlementBatchInput,
  ReleaseSettlementBatchesInput,
  SettlementBatchListQuery,
  SettlementBatchPreview,
  UpdateSettlementBatchInvoiceInput,
} from '@meiliclub/shared';
import { isSettlementImageUrl } from '@meiliclub/shared';
import { ProfitSharingExecutionService } from './profit-sharing-execution.service';

export const SETTLEMENT_BATCH_ERRORS = {
  BATCH_NOT_FOUND: 'SETTLEMENT_BATCH_NOT_FOUND',
  NO_CANDIDATES: 'SETTLEMENT_BATCH_NO_CANDIDATES',
  SHARE_OCCUPIED: 'SETTLEMENT_BATCH_SHARE_OCCUPIED',
  INVALID_STATUS: 'SETTLEMENT_BATCH_INVALID_STATUS',
  INVOICE_INVALID: 'SETTLEMENT_BATCH_INVOICE_INVALID',
  INVOICE_REQUIRED: 'SETTLEMENT_BATCH_INVOICE_REQUIRED',
  INVALID_LEDGER: 'SETTLEMENT_BATCH_INVALID_LEDGER',
  HAS_VOID_LEDGER: 'SETTLEMENT_BATCH_HAS_VOID_LEDGER',
  EMPTY_ITEMS: 'SETTLEMENT_BATCH_EMPTY_ITEMS',
  METHOD_NOT_ALLOWED: 'SETTLEMENT_BATCH_METHOD_NOT_ALLOWED',
  WX_NOT_ACTIVE: 'WX_PROFIT_SHARING_NOT_ACTIVE',
  WX_BEAUTICIAN_BATCH: 'SETTLEMENT_BATCH_BEAUTICIAN_WX_NOT_ALLOWED',
  WX_BEAUTICIAN_SHARE: 'BEAUTICIAN_OFFLINE_SETTLEMENT',
  WX_COVERAGE_INCOMPLETE: 'SETTLEMENT_BATCH_SHARE_COVERAGE_INCOMPLETE',
} as const;

export interface BatchOperator {
  id?: string | null;
  name?: string | null;
}

function batchValidation(
  message: string,
  errorCode?: string,
  details: Record<string, any> = {},
): ValidationException {
  return new ValidationException(message, {
    ...(errorCode ? { errorCode } : {}),
    ...details,
  });
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'P2002'
  );
}

function uniqueErrorText(err: unknown): string {
  const meta = (err as { meta?: unknown })?.meta;
  return `${JSON.stringify(meta ?? '')} ${(err as { message?: string })?.message ?? ''}`;
}

/**
 * 手动分账批次服务（结算批次 + 发票 + 线下/微信放行）。
 *
 * 口径：
 *   - 一张批次 = 一个受益方（DEALER/STORE/BEAUTICIAN）+ 一组流水该受益方份额快照；
 *   - 份额占用防重：服务层校验 + 迁移 partial unique index (ledger_id, beneficiary_type) WHERE removed_at IS NULL 兜底并发；
 *   - 按受益方拆分结算状态由 batch items + 批次状态 + 执行记录派生（见 helpers.deriveLedgerShareStates）；
 *   - ProfitSharingLedger.status 仅在「全部正数受益方份额均已结」时同步置 SETTLED_OFFLINE；
 *   - 取消批次（仅 DRAFT/INVOICED）把明细 removed_at 置位释放份额；
 *   - 微信真实分账放行要求引擎已激活、批次均含发票、不含美容师批次/份额、且覆盖同单全部正数受益方份额。
 */
@Injectable()
export class ProfitSharingBatchService {
  private readonly logger = new Logger(ProfitSharingBatchService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional()
    @Inject(ProfitSharingExecutionService)
    private readonly executionService?: ProfitSharingExecutionService,
  ) {}

  // ============================================
  // 序列化
  // ============================================

  toBatchView(row: any): ProfitSharingBatchView {
    return {
      id: row.id,
      batchNo: row.batchNo,
      beneficiaryType: row.beneficiaryType,
      beneficiaryKey: row.beneficiaryKey,
      beneficiaryName: row.beneficiaryName,
      periodStart: toIsoString(row.periodStart),
      periodEnd: toIsoString(row.periodEnd),
      orderCount: row.orderCount ?? 0,
      totalAmountFen: row.totalAmountFen ?? 0,
      status: row.status,
      invoiceNo: row.invoiceNo ?? null,
      invoiceAmountFen: row.invoiceAmountFen ?? null,
      invoicedAt: toIsoString(row.invoicedAt),
      invoiceImageUrls: toStringArray(row.invoiceImageUrls),
      invoiceRemark: row.invoiceRemark ?? null,
      invoicedById: row.invoicedById ?? null,
      invoicedByName: row.invoicedByName ?? null,
      invoicedAtSubmit: toIsoString(row.invoicedAtSubmit),
      settlementMethod: row.settlementMethod ?? null,
      settledAt: toIsoString(row.settledAt),
      settledBy: row.settledBy ?? null,
      settleNote: row.settleNote ?? null,
      voucherImageUrls: toStringArray(row.voucherImageUrls),
      createdById: row.createdById ?? null,
      createdByName: row.createdByName ?? null,
      createdAt: toIsoString(row.createdAt) ?? '',
      updatedAt: toIsoString(row.updatedAt) ?? '',
    };
  }

  toItemView(item: any, ledger?: any): ProfitSharingBatchItemView {
    return {
      id: item.id,
      batchId: item.batchId,
      ledgerId: item.ledgerId,
      beneficiaryType: item.beneficiaryType,
      beneficiaryKey: item.beneficiaryKey,
      amountFen: item.amountFen ?? 0,
      createdAt: toIsoString(item.createdAt) ?? '',
      removedAt: toIsoString(item.removedAt),
      orderId: ledger?.orderId ?? null,
      orderNo: ledger?.orderNo ?? null,
      source: ledger?.source ?? null,
      calcBaseFen: ledger?.calcBaseFen ?? null,
      feeRateBps: ledger?.feeRateBps ?? 0,
      feeAmountFen: ledger?.feeAmountFen ?? 0,
      distributableBaseFen:
        ledger?.calcBaseFen != null ? ledger.calcBaseFen - (ledger.feeAmountFen ?? 0) : null,
      recordedAt: toIsoString(ledger?.recordedAt),
    };
  }

  // ============================================
  // 受益方口径 / 名称 / 批次号
  // ============================================

  private beneficiaryLedgerWhere(
    beneficiaryType: ProfitSharingBatchBeneficiary,
    beneficiaryKey: string,
  ): Record<string, any> | null {
    const key = beneficiaryKey?.trim() ?? '';
    if (!key) return null;
    if (beneficiaryType === 'DEALER') {
      if (!/^-?\d+$/.test(key)) return null;
      return { dealerExternalId: Number(key), dealerAmountFen: { gt: 0 } };
    }
    if (beneficiaryType === 'BEAUTICIAN') {
      if (!/^-?\d+$/.test(key)) return null;
      return { beauticianExternalId: Number(key), beauticianAmountFen: { gt: 0 } };
    }
    // STORE：storeId ?? String(storeExternalId)，与 SettlementStatement 口径一致
    const conditions: Record<string, any>[] = [{ storeId: key }];
    if (/^\d+$/.test(key)) {
      conditions.push({ storeId: null, storeExternalId: Number(key) });
    }
    return { OR: conditions, storeAmountFen: { gt: 0 } };
  }

  private buildCandidateLedgerWhere(
    input: Pick<
      PreviewSettlementBatchInput,
      'beneficiaryType' | 'beneficiaryKey' | 'periodStart' | 'periodEnd' | 'keyword'
    >,
  ): Record<string, any> | null {
    const base = this.beneficiaryLedgerWhere(input.beneficiaryType, input.beneficiaryKey);
    if (!base) return null;
    const where: Record<string, any> = { ...base, status: { not: 'VOID' } };
    if (input.periodStart || input.periodEnd) {
      where.recordedAt = {
        ...(input.periodStart ? { gte: input.periodStart } : {}),
        ...(input.periodEnd ? { lt: input.periodEnd } : {}),
      };
    }
    const keyword = input.keyword?.trim();
    if (keyword) {
      where.orderNo = { contains: keyword, mode: 'insensitive' };
    }
    return where;
  }

  async resolveBeneficiaryName(
    beneficiaryType: ProfitSharingBatchBeneficiary,
    beneficiaryKey: string,
  ): Promise<string> {
    const key = beneficiaryKey?.trim() ?? '';
    if (!key) return key;
    try {
      if (beneficiaryType === 'DEALER') {
        if (!/^-?\d+$/.test(key)) return key;
        const dealer = await this.prisma.dealer?.findUnique?.({
          where: { externalId: Number(key) },
          select: { name: true },
        });
        return dealer?.name || key;
      }
      if (beneficiaryType === 'STORE') {
        const numeric = /^\d+$/.test(key) ? Number(key) : null;
        const storeTable = this.prisma.store;
        if (!storeTable?.findMany) return key;
        const stores = await storeTable.findMany({
          where: {
            OR: [{ id: key }, ...(numeric != null ? [{ externalId: numeric }] : [])],
          },
          select: { id: true, externalId: true, name: true },
        });
        const hit =
          stores.find((s: any) => s.id === key) ??
          (numeric != null ? stores.find((s: any) => s.externalId === numeric) : undefined) ??
          stores[0];
        return hit?.name || key;
      }
      // BEAUTICIAN
      const numeric = /^-?\d+$/.test(key) ? Number(key) : null;
      if (numeric == null) return key;
      const storeStaff = await this.prisma.storeStaff?.findUnique?.({
        where: { externalId: numeric },
        select: { name: true },
      });
      if (storeStaff?.name) return storeStaff.name;
      const accounts = await this.prisma.staffAccount?.findMany?.({
        where: {
          OR: [
            { staffExtId: numeric },
            { identities: { array_contains: { type: 'expert', extId: numeric } } },
          ],
        },
        select: { name: true, identities: true },
      });
      for (const account of accounts ?? []) {
        const idents = Array.isArray(account.identities) ? account.identities : [];
        for (const ident of idents) {
          const parsed = ident as { type?: unknown; extId?: unknown } | null;
          if (parsed && parsed.type === 'expert' && parsed.extId === numeric && account.name) {
            return account.name;
          }
        }
      }
      if (accounts?.[0]?.name) return accounts[0].name;
    } catch (err) {
      this.logger.warn(
        `受益方名称解析失败（回落 key）${beneficiaryType}:${key}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    return key;
  }

  private async nextBatchNo(client: any, now: Date, offset = 0): Promise<string> {
    const prefix = `PB${formatBatchDate(now)}-`;
    const batchTable = client?.profitSharingBatch;
    let seq = 0;
    if (batchTable?.findFirst) {
      const last = await batchTable.findFirst({
        where: { batchNo: { startsWith: prefix } },
        orderBy: { batchNo: 'desc' },
        select: { batchNo: true },
      });
      const match = last?.batchNo ? /-(\d+)$/.exec(String(last.batchNo)) : null;
      if (match) seq = Number(match[1]);
    }
    return `${prefix}${String(seq + 1 + offset).padStart(4, '0')}`;
  }

  private async getOccupiedLedgerIds(
    client: any,
    ledgerIds: string[],
    beneficiaryType: string,
  ): Promise<Set<string>> {
    const occupied = new Set<string>();
    if (ledgerIds.length === 0) return occupied;
    const itemTable = client?.profitSharingBatchItem;
    const batchTable = client?.profitSharingBatch;
    if (!itemTable?.findMany || !batchTable?.findMany) return occupied;
    const items = await itemTable.findMany({
      where: {
        ledgerId: { in: ledgerIds },
        beneficiaryType,
        removedAt: null,
      },
    });
    if (!items.length) return occupied;
    const batchIds = [...new Set(items.map((item: any) => item.batchId))];
    const batches = await batchTable.findMany({ where: { id: { in: batchIds } } });
    const activeBatchIds = new Set(
      batches.filter((b: any) => b.status !== 'CANCELLED').map((b: any) => b.id),
    );
    for (const item of items) {
      if (activeBatchIds.has(item.batchId)) occupied.add(item.ledgerId);
    }
    return occupied;
  }

  // ============================================
  // 预览 / 创建
  // ============================================

  async previewBatchCandidates(
    input: PreviewSettlementBatchInput,
  ): Promise<SettlementBatchPreview> {
    const beneficiaryName = await this.resolveBeneficiaryName(
      input.beneficiaryType,
      input.beneficiaryKey,
    );
    const where = this.buildCandidateLedgerWhere(input);
    if (!where) {
      return {
        beneficiaryType: input.beneficiaryType,
        beneficiaryKey: input.beneficiaryKey,
        beneficiaryName,
        periodStart: toIsoString(input.periodStart),
        periodEnd: toIsoString(input.periodEnd),
        orderCount: 0,
        totalAmountFen: 0,
        items: [],
      };
    }
    const ledgers = await this.prisma.profitSharingLedger.findMany({
      where,
      orderBy: { recordedAt: 'asc' },
    });
    const occupied = await this.getOccupiedLedgerIds(
      this.prisma,
      ledgers.map((l: any) => l.id),
      input.beneficiaryType,
    );
    const candidates = ledgers
      .filter((ledger: any) => !occupied.has(ledger.id))
      .map((ledger: any) => ({
        ledgerId: ledger.id,
        orderId: ledger.orderId,
        orderNo: ledger.orderNo,
        source: ledger.source,
        calcBaseFen: ledger.calcBaseFen,
        feeRateBps: ledger.feeRateBps ?? 0,
        feeAmountFen: ledger.feeAmountFen ?? 0,
        distributableBaseFen: ledger.calcBaseFen - (ledger.feeAmountFen ?? 0),
        amountFen: shareAmountOf(ledger as any, input.beneficiaryType),
        recordedAt: toIsoString(ledger.recordedAt) ?? '',
      }));
    return {
      beneficiaryType: input.beneficiaryType,
      beneficiaryKey: input.beneficiaryKey,
      beneficiaryName,
      periodStart: toIsoString(input.periodStart),
      periodEnd: toIsoString(input.periodEnd),
      orderCount: candidates.length,
      totalAmountFen: candidates.reduce((sum, item) => sum + item.amountFen, 0),
      items: candidates,
    };
  }

  async createBatch(
    input: CreateSettlementBatchInput,
    operator: BatchOperator = {},
  ): Promise<ProfitSharingBatchDetail> {
    if (input.periodStart && input.periodEnd && input.periodStart >= input.periodEnd) {
      throw batchValidation('结算周期结束时间必须晚于开始时间');
    }
    if (!BATCH_BENEFICIARY_TYPES.includes(input.beneficiaryType)) {
      throw batchValidation('批次受益方只能是经销商、门店或美容师');
    }

    let selectedLedgers: any[];
    if (input.ledgerIds && input.ledgerIds.length > 0) {
      const ids = [...new Set(input.ledgerIds.map((id) => id.trim()).filter(Boolean))];
      selectedLedgers = await this.prisma.profitSharingLedger.findMany({
        where: { id: { in: ids } },
      });
      if (selectedLedgers.length !== ids.length) {
        throw batchValidation('部分勾选的流水不存在', SETTLEMENT_BATCH_ERRORS.INVALID_LEDGER);
      }
      for (const ledger of selectedLedgers) {
        if (ledger.status === 'VOID') {
          throw batchValidation(
            `订单 ${ledger.orderNo} 的流水已作废，不可加入批次`,
            SETTLEMENT_BATCH_ERRORS.INVALID_LEDGER,
          );
        }
        if (
          shareAmountOf(ledger as any, input.beneficiaryType) <= 0 ||
          shareKeyOf(ledger as any, input.beneficiaryType) !== input.beneficiaryKey
        ) {
          throw batchValidation(
            `订单 ${ledger.orderNo} 不属于该受益方或该受益方份额为 0，不可加入批次`,
            SETTLEMENT_BATCH_ERRORS.INVALID_LEDGER,
          );
        }
      }
    } else {
      const where = this.buildCandidateLedgerWhere(input);
      if (!where) {
        throw batchValidation('暂无可入批的结算明细', SETTLEMENT_BATCH_ERRORS.NO_CANDIDATES);
      }
      const candidates = await this.prisma.profitSharingLedger.findMany({
        where,
        orderBy: { recordedAt: 'asc' },
      });
      const occupied = await this.getOccupiedLedgerIds(
        this.prisma,
        candidates.map((l: any) => l.id),
        input.beneficiaryType,
      );
      selectedLedgers = candidates.filter((l: any) => !occupied.has(l.id));
    }

    if (selectedLedgers.length === 0) {
      throw batchValidation('暂无可入批的结算明细', SETTLEMENT_BATCH_ERRORS.NO_CANDIDATES);
    }

    const ledgerIds = selectedLedgers.map((l: any) => l.id);
    const beneficiaryName =
      input.beneficiaryName?.trim() ||
      (await this.resolveBeneficiaryName(input.beneficiaryType, input.beneficiaryKey));
    const totalAmountFen = selectedLedgers.reduce(
      (sum, ledger) => sum + shareAmountOf(ledger as any, input.beneficiaryType),
      0,
    );
    const now = new Date();

    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const created = await this.prisma.$transaction(async (tx: any) => {
          const occupied = await this.getOccupiedLedgerIds(tx, ledgerIds, input.beneficiaryType);
          if (occupied.size > 0) {
            throw batchValidation(
              '部分份额已被其他批次占用，请刷新后重试',
              SETTLEMENT_BATCH_ERRORS.SHARE_OCCUPIED,
            );
          }
          const batchNo = await this.nextBatchNo(tx, now, attempt);
          const batch = await tx.profitSharingBatch.create({
            data: {
              batchNo,
              beneficiaryType: input.beneficiaryType,
              beneficiaryKey: input.beneficiaryKey,
              beneficiaryName,
              periodStart: input.periodStart ?? null,
              periodEnd: input.periodEnd ?? null,
              orderCount: selectedLedgers.length,
              totalAmountFen,
              status: 'DRAFT',
              createdById: operator.id ?? null,
              createdByName: operator.name ?? null,
            },
          });
          const itemRows = selectedLedgers.map((ledger) => ({
            batchId: batch.id,
            ledgerId: ledger.id,
            beneficiaryType: input.beneficiaryType,
            beneficiaryKey: input.beneficiaryKey,
            amountFen: shareAmountOf(ledger as any, input.beneficiaryType),
          }));
          if (typeof tx.profitSharingBatchItem.createMany === 'function') {
            await tx.profitSharingBatchItem.createMany({ data: itemRows });
          } else {
            for (const row of itemRows) {
              await tx.profitSharingBatchItem.create({ data: row });
            }
          }
          return batch;
        });
        return this.getBatch(created.id);
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          const text = uniqueErrorText(err);
          if (text.includes('batch_no')) continue;
          throw batchValidation(
            '部分份额已被其他批次占用，请刷新后重试',
            SETTLEMENT_BATCH_ERRORS.SHARE_OCCUPIED,
          );
        }
        throw err;
      }
    }
    throw new ConflictException('批次号生成冲突，请重试', SETTLEMENT_BATCH_ERRORS.SHARE_OCCUPIED);
  }

  // ============================================
  // 发票
  // ============================================

  private assertInvoiceFieldsValid(fields: {
    invoiceNo?: string | null;
    invoiceAmountFen?: number | null;
    invoicedAt?: Date | string | null;
    invoiceImageUrls?: unknown;
  }): void {
    const invoiceNo = fields.invoiceNo?.trim() ?? '';
    if (!invoiceNo) {
      throw batchValidation('发票号不能为空', SETTLEMENT_BATCH_ERRORS.INVOICE_INVALID);
    }
    const amount = Number(fields.invoiceAmountFen ?? 0);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw batchValidation(
        '发票含税金额必须为大于 0 的整数（分）',
        SETTLEMENT_BATCH_ERRORS.INVOICE_INVALID,
      );
    }
    if (!fields.invoicedAt || Number.isNaN(new Date(fields.invoicedAt).getTime())) {
      throw batchValidation('开票日期不合法', SETTLEMENT_BATCH_ERRORS.INVOICE_INVALID);
    }
    const urls = toStringArray(fields.invoiceImageUrls);
    if (urls.length < 1 || urls.length > 5) {
      throw batchValidation('发票图片/附件须为 1–5 张', SETTLEMENT_BATCH_ERRORS.INVOICE_INVALID);
    }
    for (const url of urls) {
      if (!isSettlementImageUrl(url)) {
        throw batchValidation(
          `发票图片地址不合法：${url}`,
          SETTLEMENT_BATCH_ERRORS.INVOICE_INVALID,
        );
      }
    }
  }

  /** 校验批次已登记发票是否完整；BEAUTICIAN 批次可不强制发票，但若填写任一发票字段则完整校验 */
  private assertBatchInvoiceComplete(batch: any): void {
    const urls = toStringArray(batch.invoiceImageUrls);
    const hasAnyInvoice =
      Boolean(batch.invoiceNo?.trim()) ||
      batch.invoiceAmountFen != null ||
      batch.invoicedAt != null ||
      urls.length > 0;
    if (batch.beneficiaryType === 'BEAUTICIAN' && !hasAnyInvoice) return;
    if (!hasAnyInvoice) {
      throw batchValidation(
        '放行前须先登记发票（发票号、含税金额、开票日期、发票图片）',
        SETTLEMENT_BATCH_ERRORS.INVOICE_REQUIRED,
      );
    }
    try {
      this.assertInvoiceFieldsValid({
        invoiceNo: batch.invoiceNo,
        invoiceAmountFen: batch.invoiceAmountFen,
        invoicedAt: batch.invoicedAt,
        invoiceImageUrls: batch.invoiceImageUrls,
      });
    } catch (err) {
      if (err instanceof ValidationException) {
        throw batchValidation(
          `发票信息不完整或不合法：${err.message}`,
          SETTLEMENT_BATCH_ERRORS.INVOICE_INVALID,
        );
      }
      throw err;
    }
  }

  async updateBatchInvoice(
    input: UpdateSettlementBatchInvoiceInput,
    operator: BatchOperator = {},
  ): Promise<ProfitSharingBatchView> {
    this.assertInvoiceFieldsValid(input);
    const batch = await this.prisma.profitSharingBatch.findUnique({ where: { id: input.id } });
    if (!batch) {
      throw new NotFoundBusinessException(
        'ProfitSharingBatch',
        input.id,
        SETTLEMENT_BATCH_ERRORS.BATCH_NOT_FOUND,
      );
    }
    if (!['DRAFT', 'INVOICED'].includes(batch.status)) {
      throw batchValidation(
        `当前批次状态 ${batch.status} 不可修改发票`,
        SETTLEMENT_BATCH_ERRORS.INVALID_STATUS,
      );
    }
    const now = new Date();
    const updated = await this.prisma.profitSharingBatch.update({
      where: { id: batch.id },
      data: {
        status: 'INVOICED',
        invoiceNo: input.invoiceNo.trim(),
        invoiceAmountFen: input.invoiceAmountFen,
        invoicedAt: input.invoicedAt,
        invoiceImageUrls: input.invoiceImageUrls as any,
        invoiceRemark: input.invoiceRemark?.trim() ? input.invoiceRemark.trim() : null,
        invoicedById: operator.id ?? null,
        invoicedByName: operator.name ?? null,
        invoicedAtSubmit: now,
      },
    });
    return this.toBatchView(updated);
  }

  // ============================================
  // 线下放行 / 取消 / 微信放行
  // ============================================

  private async syncLedgersFullySettledInTx(
    tx: any,
    ledgerIds: string[],
    now: Date,
    operatorId: string | null,
    settleNote: string | null,
  ): Promise<number> {
    if (ledgerIds.length === 0) return 0;
    const ledgers = await tx.profitSharingLedger.findMany({ where: { id: { in: ledgerIds } } });
    const itemsMap = await loadItemsWithBatchesForLedgers(tx, ledgerIds);
    const orderStatusMap = await loadOrderStatusMapForLedgers(tx, ledgers);
    let updatedCount = 0;
    for (const ledger of ledgers) {
      if (ledger.status === 'VOID' || ledger.status === 'SETTLED_OFFLINE') continue;
      const states = deriveLedgerShareStates(ledger, itemsMap.get(ledger.id) ?? [], orderStatusMap);
      if (!isLedgerFullySettled(ledger, states)) continue;
      await tx.profitSharingLedger.update({
        where: { id: ledger.id },
        data: {
          status: 'SETTLED_OFFLINE',
          settledAt: ledger.settledAt ?? now,
          settledBy: ledger.settledBy ?? operatorId,
          settleNote: ledger.settleNote ?? settleNote,
        },
      });
      updatedCount += 1;
    }
    return updatedCount;
  }

  async releaseBatch(
    input: ReleaseSettlementBatchInput,
    operator: BatchOperator = {},
  ): Promise<{
    batch: ProfitSharingBatchView;
    settledCount: number;
    fullySettledLedgerCount: number;
  }> {
    if (input.method !== 'OFFLINE') {
      throw batchValidation(
        '线下放行仅支持 OFFLINE；微信真实分账请使用批量放行',
        SETTLEMENT_BATCH_ERRORS.METHOD_NOT_ALLOWED,
      );
    }
    if (input.voucherImageUrls != null) {
      if (input.voucherImageUrls.length > 5) {
        throw batchValidation('打款凭证最多 5 张', SETTLEMENT_BATCH_ERRORS.INVOICE_INVALID);
      }
      for (const url of input.voucherImageUrls) {
        if (!isSettlementImageUrl(url)) {
          throw batchValidation('打款凭证图片地址不合法', SETTLEMENT_BATCH_ERRORS.INVOICE_INVALID);
        }
      }
    }
    const batch = await this.prisma.profitSharingBatch.findUnique({ where: { id: input.id } });
    if (!batch) {
      throw new NotFoundBusinessException(
        'ProfitSharingBatch',
        input.id,
        SETTLEMENT_BATCH_ERRORS.BATCH_NOT_FOUND,
      );
    }
    if (!['DRAFT', 'INVOICED'].includes(batch.status)) {
      throw batchValidation(
        `当前批次状态 ${batch.status} 不可放行`,
        SETTLEMENT_BATCH_ERRORS.INVALID_STATUS,
      );
    }
    this.assertBatchInvoiceComplete(batch);

    const items = await this.prisma.profitSharingBatchItem.findMany({
      where: { batchId: batch.id, removedAt: null },
    });
    if (items.length === 0) {
      throw batchValidation('批次没有有效明细', SETTLEMENT_BATCH_ERRORS.EMPTY_ITEMS);
    }
    const ledgerIds = items.map((item: any) => item.ledgerId);
    const ledgers = await this.prisma.profitSharingLedger.findMany({
      where: { id: { in: ledgerIds } },
    });
    const ledgerMap = new Map(ledgers.map((l: any) => [l.id, l]));
    for (const item of items) {
      const ledger = ledgerMap.get(item.ledgerId);
      if (!ledger) {
        throw batchValidation(
          `批次明细关联流水 ${item.ledgerId} 不存在`,
          SETTLEMENT_BATCH_ERRORS.INVALID_LEDGER,
        );
      }
      if (ledger.status === 'VOID') {
        throw batchValidation(
          `批次内含已作废流水（订单 ${ledger.orderNo}），请取消批次后重建`,
          SETTLEMENT_BATCH_ERRORS.HAS_VOID_LEDGER,
        );
      }
    }

    const now = new Date();
    const settleNote = input.settleNote?.trim() ? input.settleNote.trim() : null;
    const operatorId = operator.id ?? null;
    const result = await this.prisma.$transaction(async (tx: any) => {
      const current = await tx.profitSharingBatch.findUnique({ where: { id: batch.id } });
      if (!current || !['DRAFT', 'INVOICED'].includes(current.status)) {
        throw batchValidation(
          `当前批次状态 ${current?.status ?? 'UNKNOWN'} 不可放行`,
          SETTLEMENT_BATCH_ERRORS.INVALID_STATUS,
        );
      }
      const updated = await tx.profitSharingBatch.update({
        where: { id: batch.id },
        data: {
          status: 'SETTLED',
          settlementMethod: 'OFFLINE',
          settledAt: now,
          settledBy: operatorId,
          settleNote,
          voucherImageUrls: (input.voucherImageUrls ?? null) as any,
        },
      });
      const fullySettledLedgerCount = await this.syncLedgersFullySettledInTx(
        tx,
        ledgerIds,
        now,
        operatorId,
        settleNote,
      );
      return { updated, fullySettledLedgerCount };
    });

    return {
      batch: this.toBatchView(result.updated),
      settledCount: items.length,
      fullySettledLedgerCount: result.fullySettledLedgerCount,
    };
  }

  async cancelBatch(
    input: CancelSettlementBatchInput,
    operator: BatchOperator = {},
  ): Promise<ProfitSharingBatchView> {
    const batch = await this.prisma.profitSharingBatch.findUnique({ where: { id: input.id } });
    if (!batch) {
      throw new NotFoundBusinessException(
        'ProfitSharingBatch',
        input.id,
        SETTLEMENT_BATCH_ERRORS.BATCH_NOT_FOUND,
      );
    }
    if (!['DRAFT', 'INVOICED'].includes(batch.status)) {
      throw batchValidation(
        `当前批次状态 ${batch.status} 不可取消`,
        SETTLEMENT_BATCH_ERRORS.INVALID_STATUS,
      );
    }
    const now = new Date();
    const operatorId = operator.id ?? null;
    const updated = await this.prisma.$transaction(async (tx: any) => {
      const row = await tx.profitSharingBatch.update({
        where: { id: batch.id },
        data: { status: 'CANCELLED' },
      });
      await tx.profitSharingBatchItem.updateMany({
        where: { batchId: batch.id, removedAt: null },
        data: { removedAt: now, removedById: operatorId },
      });
      return row;
    });
    this.logger.log(
      `结算批次已取消 batch=${batch.batchNo} operator=${operatorId ?? 'unknown'} reason=${
        input.reason?.trim() || '-'
      }`,
    );
    return this.toBatchView(updated);
  }

  async releaseBatches(
    input: ReleaseSettlementBatchesInput,
    operator: BatchOperator = {},
  ): Promise<{
    batches: ProfitSharingBatchView[];
    ledgerIds: string[];
    scan: unknown;
  }> {
    if (input.method !== 'WX_PROFIT_SHARING') {
      throw batchValidation(
        '多批放行仅支持 WX_PROFIT_SHARING；线下结算请使用单批放行',
        SETTLEMENT_BATCH_ERRORS.METHOD_NOT_ALLOWED,
      );
    }
    if (!this.executionService?.isActive?.()) {
      throw batchValidation(
        '微信真实分账引擎未开启（需开启 PROFIT_SHARING_ENABLED 且 WX_PAY_MODE=partner），请先在平台参数开启后再放行微信分账',
        SETTLEMENT_BATCH_ERRORS.WX_NOT_ACTIVE,
      );
    }

    const ids = [...new Set(input.ids.map((id) => id.trim()).filter(Boolean))];
    if (ids.length === 0) {
      throw batchValidation('至少选择一个批次', SETTLEMENT_BATCH_ERRORS.BATCH_NOT_FOUND);
    }
    const batches = await this.prisma.profitSharingBatch.findMany({ where: { id: { in: ids } } });
    const batchMap = new Map(batches.map((b: any) => [b.id, b]));
    for (const id of ids) {
      if (!batchMap.has(id)) {
        throw new NotFoundBusinessException(
          'ProfitSharingBatch',
          id,
          SETTLEMENT_BATCH_ERRORS.BATCH_NOT_FOUND,
        );
      }
    }
    const orderedBatches = ids.map((id) => batchMap.get(id));
    for (const batch of orderedBatches) {
      if (!['DRAFT', 'INVOICED'].includes(batch.status)) {
        throw batchValidation(
          `批次 ${batch.batchNo} 当前状态 ${batch.status} 不可放行`,
          SETTLEMENT_BATCH_ERRORS.INVALID_STATUS,
        );
      }
      if (batch.beneficiaryType === 'BEAUTICIAN') {
        throw batchValidation(
          `批次 ${batch.batchNo} 为美容师批次，美容师份额需线下结算，不可走微信分账`,
          SETTLEMENT_BATCH_ERRORS.WX_BEAUTICIAN_BATCH,
        );
      }
      this.assertBatchInvoiceComplete(batch);
    }

    const releaseBatchIds = orderedBatches.map((b: any) => b.id);
    const items = await this.prisma.profitSharingBatchItem.findMany({
      where: { batchId: { in: releaseBatchIds }, removedAt: null },
    });
    const itemCountByBatch = new Map<string, number>();
    for (const item of items) {
      itemCountByBatch.set(item.batchId, (itemCountByBatch.get(item.batchId) ?? 0) + 1);
    }
    for (const batch of orderedBatches) {
      if ((itemCountByBatch.get(batch.id) ?? 0) === 0) {
        throw batchValidation(
          `批次 ${batch.batchNo} 没有有效明细`,
          SETTLEMENT_BATCH_ERRORS.EMPTY_ITEMS,
        );
      }
    }

    const ledgerIds = [...new Set(items.map((item: any) => item.ledgerId))];
    const ledgers = await this.prisma.profitSharingLedger.findMany({
      where: { id: { in: ledgerIds } },
    });
    const ledgerMap = new Map(ledgers.map((l: any) => [l.id, l]));
    for (const item of items) {
      const ledger = ledgerMap.get(item.ledgerId);
      if (!ledger) {
        throw batchValidation(
          `批次明细关联流水 ${item.ledgerId} 不存在`,
          SETTLEMENT_BATCH_ERRORS.INVALID_LEDGER,
        );
      }
      if (ledger.status === 'VOID') {
        throw batchValidation(
          `批次内含已作废流水（订单 ${ledger.orderNo}），请取消批次后重建`,
          SETTLEMENT_BATCH_ERRORS.HAS_VOID_LEDGER,
        );
      }
    }

    // 美容师份额拦截 + 同单全部正数份额覆盖校验
    const itemsMap = await loadItemsWithBatchesForLedgers(this.prisma, ledgerIds);
    const orderStatusMap = await loadOrderStatusMapForLedgers(this.prisma, ledgers);
    const releaseSet = new Set(releaseBatchIds);
    const violations: Array<{ orderNo: string; beneficiaryType: string }> = [];
    for (const ledger of ledgers) {
      if ((ledger.beauticianAmountFen ?? 0) > 0) {
        throw batchValidation(
          `订单 ${ledger.orderNo} 含美容师分账份额，美容师份额需线下结算，不可走微信分账`,
          SETTLEMENT_BATCH_ERRORS.WX_BEAUTICIAN_SHARE,
        );
      }
    }
    for (const ledger of ledgers) {
      const ledgerItems: BatchItemLike[] = itemsMap.get(ledger.id) ?? [];
      const states = deriveLedgerShareStates(ledger, ledgerItems, orderStatusMap);
      const stateOf = (type: string) =>
        type === 'DEALER'
          ? states.dealerSettleState
          : type === 'STORE'
            ? states.storeSettleState
            : states.beauticianSettleState;
      for (const share of extractPositiveShares(ledger)) {
        if (share.type === 'BEAUTICIAN') continue;
        if (stateOf(share.type) === 'SETTLED') continue;
        const inRelease = ledgerItems.some(
          (item) =>
            item.beneficiaryType === share.type &&
            item.batch &&
            releaseSet.has(item.batch.id) &&
            item.batch.status !== 'CANCELLED',
        );
        if (inRelease) continue;
        const inExecuting = ledgerItems.some(
          (item) =>
            item.beneficiaryType === share.type &&
            item.batch &&
            item.batch.status === 'EXECUTING' &&
            item.batch.settlementMethod === 'WX_PROFIT_SHARING',
        );
        if (inExecuting) continue;
        violations.push({ orderNo: ledger.orderNo, beneficiaryType: share.type });
      }
    }
    if (violations.length > 0) {
      const preview = violations
        .slice(0, 5)
        .map((v) => `${v.orderNo}(${v.beneficiaryType})`)
        .join('、');
      throw batchValidation(
        `批次未覆盖同单全部受益方份额（需一并放行或已线下结清）：${preview}${
          violations.length > 5 ? ` 等 ${violations.length} 项` : ''
        }`,
        SETTLEMENT_BATCH_ERRORS.WX_COVERAGE_INCOMPLETE,
        { violations },
      );
    }

    const now = new Date();
    const settleNote = input.settleNote?.trim() ? input.settleNote.trim() : null;
    const operatorId = operator.id ?? null;
    await this.prisma.$transaction(async (tx: any) => {
      for (const batch of orderedBatches) {
        const current = await tx.profitSharingBatch.findUnique({ where: { id: batch.id } });
        if (!current || !['DRAFT', 'INVOICED'].includes(current.status)) {
          throw batchValidation(
            `批次 ${batch.batchNo} 当前状态 ${current?.status ?? 'UNKNOWN'} 不可放行`,
            SETTLEMENT_BATCH_ERRORS.INVALID_STATUS,
          );
        }
        await tx.profitSharingBatch.update({
          where: { id: batch.id },
          data: {
            status: 'EXECUTING',
            settlementMethod: 'WX_PROFIT_SHARING',
            settledBy: operatorId,
            settleNote,
          },
        });
      }
    });

    // 放行后即时触发执行引擎（不依赖 10 分钟 cron）；失败不抛，批次保持 EXECUTING 由定时任务兜底
    let scan: unknown = null;
    try {
      if (typeof this.executionService.executeReleasedLedgers === 'function') {
        scan = await this.executionService.executeReleasedLedgers(ledgerIds, now);
      }
    } catch (err) {
      this.logger.warn(
        `微信分账放行即时触发执行失败（批次保持 EXECUTING，等待定时任务重试）: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    const refreshed = await this.prisma.profitSharingBatch.findMany({
      where: { id: { in: ids } },
    });
    const refreshedMap = new Map(refreshed.map((b: any) => [b.id, b]));
    const refreshedViews = ids
      .map((id) => refreshedMap.get(id))
      .filter(Boolean)
      .map((row: any) => this.toBatchView(row));
    return { batches: refreshedViews, ledgerIds, scan };
  }

  // ============================================
  // 查询 / 导出
  // ============================================

  private buildBatchWhere(query?: SettlementBatchListQuery): Record<string, any> {
    const where: Record<string, any> = {};
    if (!query) return where;
    if (query.status) where.status = query.status;
    if (query.beneficiaryType) where.beneficiaryType = query.beneficiaryType;
    if (query.beneficiaryKey) where.beneficiaryKey = query.beneficiaryKey;
    if (query.keyword?.trim()) {
      const keyword = query.keyword.trim();
      where.OR = [
        { batchNo: { contains: keyword, mode: 'insensitive' } },
        { beneficiaryName: { contains: keyword, mode: 'insensitive' } },
      ];
    }
    if (query.periodStartFrom) where.periodStart = { gte: query.periodStartFrom };
    if (query.periodEndTo) where.periodEnd = { lte: query.periodEndTo };
    if (query.createdFrom || query.createdTo) {
      where.createdAt = {
        ...(query.createdFrom ? { gte: query.createdFrom } : {}),
        ...(query.createdTo ? { lte: query.createdTo } : {}),
      };
    }
    return where;
  }

  async listBatches(query?: SettlementBatchListQuery) {
    const page = query?.page ?? 1;
    const pageSize = query?.pageSize ?? query?.limit ?? 20;
    const skip = (page - 1) * pageSize;
    const where = this.buildBatchWhere(query);
    const [rows, total] = await Promise.all([
      this.prisma.profitSharingBatch.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.profitSharingBatch.count({ where }),
    ]);
    return {
      items: rows.map((row: any) => this.toBatchView(row)),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async getBatch(id: string): Promise<ProfitSharingBatchDetail> {
    const batch = await this.prisma.profitSharingBatch.findUnique({ where: { id } });
    if (!batch) {
      throw new NotFoundBusinessException(
        'ProfitSharingBatch',
        id,
        SETTLEMENT_BATCH_ERRORS.BATCH_NOT_FOUND,
      );
    }
    const items = await this.prisma.profitSharingBatchItem.findMany({
      where: { batchId: id, removedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    const ledgerIds = items.map((item: any) => item.ledgerId);
    const ledgers = ledgerIds.length
      ? await this.prisma.profitSharingLedger.findMany({ where: { id: { in: ledgerIds } } })
      : [];
    const ledgerMap = new Map(ledgers.map((l: any) => [l.id, l]));
    return {
      batch: this.toBatchView(batch),
      items: items.map((item: any) => this.toItemView(item, ledgerMap.get(item.ledgerId))),
    };
  }

  async exportBatches(query?: SettlementBatchListQuery) {
    const where = this.buildBatchWhere(query);
    const rows = await this.prisma.profitSharingBatch.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 10000,
    });
    return {
      rows: rows.map((row: any) => ({
        batchNo: row.batchNo,
        beneficiaryType: row.beneficiaryType,
        beneficiaryKey: row.beneficiaryKey,
        beneficiaryName: row.beneficiaryName,
        periodStart: row.periodStart,
        periodEnd: row.periodEnd,
        orderCount: row.orderCount,
        totalAmountFen: row.totalAmountFen,
        status: row.status as ProfitSharingBatchStatus,
        invoiceNo: row.invoiceNo ?? null,
        invoiceAmountFen: row.invoiceAmountFen ?? null,
        invoicedAt: row.invoicedAt ?? null,
        settlementMethod: row.settlementMethod ?? null,
        settledAt: row.settledAt ?? null,
        settledBy: row.settledBy ?? null,
        settleNote: row.settleNote ?? null,
        createdAt: row.createdAt,
      })),
    };
  }
}

export type { SettlementBatchListQuery, ProfitSharingBatchStatus, BatchLike };
