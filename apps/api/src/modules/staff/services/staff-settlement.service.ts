import { Inject, Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  BusinessException,
  ForbiddenBusinessException,
  ValidationException,
} from '../../../core/exceptions';
import type { StaffIdentity } from '../staff.tokens';
import {
  SubmitSettlementBatchInvoiceSchema,
  type ProfitSharingBatchBeneficiary,
  type ProfitSharingShareSettleState,
  type StaffSettlementBatchListQuery,
  type StaffSettlementBatchListResult,
  type StaffSettlementBatchSummary,
  type ProfitSharingBatchDetail,
  type ProfitSharingBatchView,
} from '@meiliclub/shared';
import { ProfitSharingBatchService } from '../../settlement/services/profit-sharing-batch.service';
import {
  BATCH_BENEFICIARY_TYPES,
  deriveLedgerShareStates,
  extractPositiveShares,
  isLedgerFullySettled,
  loadItemsWithBatchesForLedgers,
  loadOrderStatusMapForLedgers,
} from '../../settlement/services/profit-sharing-batch.helpers';

export const STAFF_SETTLEMENT_ERRORS = {
  LEDGER_NOT_FOUND: 'STAFF_SETTLEMENT_LEDGER_NOT_FOUND',
  BATCH_NOT_FOUND: 'STAFF_SETTLEMENT_BATCH_NOT_FOUND',
  FORBIDDEN: 'STAFF_SETTLEMENT_FORBIDDEN',
  BATCH_NOT_DRAFT: 'STAFF_SETTLEMENT_BATCH_NOT_DRAFT',
} as const;

export type StaffProfitSharingViewerRole = 'DEALER' | 'STORE' | 'HQ' | 'BEAUTICIAN';

export interface StaffProfitSharingLedgerDetail {
  id: string;
  orderNo: string;
  source: string;
  status: 'PENDING' | 'SETTLED_OFFLINE' | 'VOID';
  calcBaseFen: number;
  dealerRateBps: number;
  dealerAmountFen: number;
  storeRateBps: number;
  storeAmountFen: number;
  beauticianRateBps: number;
  beauticianAmountFen: number;
  brandAmountFen: number;
  dealerName: string | null;
  storeName: string | null;
  beauticianName: string | null;
  recordedAt: string;
  settledAt: string | null;
  settleNote: string | null;
  viewerRole: StaffProfitSharingViewerRole;
  viewerAmountFen: number | null;
  /** 当前浏览者对应受益方份额结算状态（HQ 无单一受益方份额时为 null） */
  shareSettleState: ProfitSharingShareSettleState | null;
  shareBatchNo: string | null;
}

type StaffBatchScope =
  | { kind: 'HQ' }
  | { kind: 'DEALER'; keys: string[] }
  | { kind: 'STORE'; keys: string[]; storeIds: string[]; numbers: number[] }
  | { kind: 'BEAUTICIAN'; keys: string[]; numbers: number[] };

/** 解析 staff_accounts.identities Json 中的 expert extId 列表（脏数据收敛为空） */
function parseExpertExtIds(raw: unknown): number[] {
  const out: number[] = [];
  if (!Array.isArray(raw)) return out;
  for (const item of raw) {
    const parsed = item as { type?: unknown; extId?: unknown } | null;
    if (parsed && parsed.type === 'expert' && typeof parsed.extId === 'number') {
      out.push(parsed.extId);
    }
  }
  return out;
}

/**
 * 员工端分账只读服务（GET /api/staff/settlement/**）。
 * 权限按 StaffIdentity（不走后台 settlement:read）：
 * - HQ：全部批次/流水（批次可选 beneficiaryType 过滤）
 * - DEALER：beneficiaryType=DEALER 且 beneficiaryKey=String(staff.dealerId)
 * - STORE：beneficiaryType=STORE 且 beneficiaryKey ∈ 本人门店集合（StoreStaff.externalId=staffExtId → store.id，
 *   及 staff.dealerId 对齐 storeExternalId 口径）
 * - SELF（identities 含 expert）：beneficiaryType=BEAUTICIAN 且 beneficiaryKey ∈ 本人 expert extId 集合
 * - 其余 403
 */
@Injectable()
export class StaffSettlementService {
  private readonly batchService: ProfitSharingBatchService;

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(ProfitSharingBatchService)
    batchService?: ProfitSharingBatchService,
  ) {
    this.batchService = batchService ?? new ProfitSharingBatchService(prisma);
  }

  // ============================================
  // 批次列表 / 详情 / 发票
  // ============================================

  async listBatchesForStaff(
    staff: StaffIdentity,
    query?: StaffSettlementBatchListQuery,
  ): Promise<StaffSettlementBatchListResult> {
    const scope = await this.resolveStaffBatchScope(staff);
    const page = query?.page ?? 1;
    const pageSize = query?.pageSize ?? 20;
    const emptySummary: StaffSettlementBatchSummary = {
      pendingAmountFen: 0,
      inBatchAmountFen: 0,
      settledAmountFen: 0,
      pendingOrderCount: 0,
    };

    const where: Record<string, any> = {};
    if (query?.status) where.status = query.status;
    if (scope.kind === 'HQ') {
      if (query?.beneficiaryType) where.beneficiaryType = query.beneficiaryType;
    } else if (scope.kind === 'DEALER') {
      where.beneficiaryType = 'DEALER';
      where.beneficiaryKey = { in: scope.keys };
    } else if (scope.kind === 'STORE') {
      where.beneficiaryType = 'STORE';
      if (scope.keys.length === 0) {
        return { list: [], total: 0, page, pageSize, summary: emptySummary };
      }
      where.beneficiaryKey = { in: scope.keys };
    } else {
      where.beneficiaryType = 'BEAUTICIAN';
      if (scope.keys.length === 0) {
        return { list: [], total: 0, page, pageSize, summary: emptySummary };
      }
      where.beneficiaryKey = { in: scope.keys };
    }

    const [rows, total, summary] = await Promise.all([
      this.prisma.profitSharingBatch.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.profitSharingBatch.count({ where }),
      this.computeSummaryForScope(scope, staff),
    ]);
    return {
      list: rows.map((row: any) => this.batchService.toBatchView(row)),
      total,
      page,
      pageSize,
      summary,
    };
  }

  async getBatchForStaff(staff: StaffIdentity, batchId: string): Promise<ProfitSharingBatchDetail> {
    const scope = await this.resolveStaffBatchScope(staff);
    const batch = await this.prisma.profitSharingBatch.findUnique({ where: { id: batchId } });
    if (!batch) {
      throw new BusinessException({
        message: '分账批次不存在',
        errorCode: STAFF_SETTLEMENT_ERRORS.BATCH_NOT_FOUND,
        statusCode: 404,
      });
    }
    if (!this.batchInScope(scope, batch)) {
      throw new ForbiddenBusinessException('无权访问该分账批次', STAFF_SETTLEMENT_ERRORS.FORBIDDEN);
    }
    return this.batchService.getBatch(batchId);
  }

  async submitBatchInvoiceForStaff(
    staff: StaffIdentity,
    batchId: string,
    input: unknown,
  ): Promise<ProfitSharingBatchView> {
    // 仅 DEALER / STORE 可向本人范围的 DRAFT 批次提交发票
    const scope = await this.resolveStaffBatchScope(staff, { forInvoice: true });
    const batch = await this.prisma.profitSharingBatch.findUnique({ where: { id: batchId } });
    if (!batch) {
      throw new BusinessException({
        message: '分账批次不存在',
        errorCode: STAFF_SETTLEMENT_ERRORS.BATCH_NOT_FOUND,
        statusCode: 404,
      });
    }
    if (!this.batchInScope(scope, batch)) {
      throw new ForbiddenBusinessException('无权提交该批次发票', STAFF_SETTLEMENT_ERRORS.FORBIDDEN);
    }
    if (batch.status !== 'DRAFT') {
      throw new ValidationException(`仅待开票（DRAFT）批次可提交发票，当前状态 ${batch.status}`, {
        errorCode: STAFF_SETTLEMENT_ERRORS.BATCH_NOT_DRAFT,
      });
    }
    let parsed: ReturnType<typeof SubmitSettlementBatchInvoiceSchema.parse>;
    try {
      parsed = SubmitSettlementBatchInvoiceSchema.parse(input);
    } catch (err) {
      const message =
        err && typeof err === 'object' && 'issues' in err
          ? ((err as any).issues?.[0]?.message ?? '发票信息不合法')
          : '发票信息不合法';
      throw new ValidationException(message);
    }
    return this.batchService.updateBatchInvoice(
      { id: batchId, ...parsed },
      {
        id: staff.accountId ?? String(staff.staffExtId ?? ''),
        name: staff.name ?? null,
      },
    );
  }

  /** 员工端批次范围解析（HQ/DEALER/STORE/SELF-expert，其余 403） */
  private async resolveStaffBatchScope(
    staff: StaffIdentity,
    options: { forInvoice?: boolean } = {},
  ): Promise<StaffBatchScope> {
    if (staff.scope === 'HQ') {
      if (options.forInvoice) {
        throw new ForbiddenBusinessException(
          '仅经销商或门店可提交批次发票',
          STAFF_SETTLEMENT_ERRORS.FORBIDDEN,
        );
      }
      return { kind: 'HQ' };
    }
    if (staff.scope === 'DEALER') {
      return { kind: 'DEALER', keys: [String(staff.dealerId)] };
    }
    if (staff.scope === 'STORE') {
      const keys = new Set<string>();
      if (staff.dealerId != null) keys.add(String(staff.dealerId));
      const storeStaff = await this.prisma.storeStaff?.findUnique?.({
        where: { externalId: staff.staffExtId },
        select: { storeId: true },
      });
      if (storeStaff?.storeId) keys.add(storeStaff.storeId);
      const list = [...keys].filter(Boolean);
      const numbers = list.filter((k) => /^\d+$/.test(k)).map((k) => Number(k));
      return {
        kind: 'STORE',
        keys: list,
        storeIds: list.filter((k) => !/^\d+$/.test(k)),
        numbers,
      };
    }
    if (staff.scope === 'SELF') {
      if (options.forInvoice) {
        throw new ForbiddenBusinessException(
          '仅经销商或门店可提交批次发票',
          STAFF_SETTLEMENT_ERRORS.FORBIDDEN,
        );
      }
      if (!(staff.identities ?? []).includes('expert')) {
        throw new ForbiddenBusinessException('无权访问分账批次', STAFF_SETTLEMENT_ERRORS.FORBIDDEN);
      }
      const keys = new Set<string>();
      if (staff.staffExtId != null) keys.add(String(staff.staffExtId));
      const account = await this.prisma.staffAccount?.findUnique?.({
        where: { id: staff.accountId },
        select: { identities: true },
      });
      for (const extId of parseExpertExtIds(account?.identities)) keys.add(String(extId));
      const list = [...keys].filter(Boolean);
      return {
        kind: 'BEAUTICIAN',
        keys: list,
        numbers: list.filter((k) => /^-?\d+$/.test(k)).map((k) => Number(k)),
      };
    }
    throw new ForbiddenBusinessException('无权访问分账批次', STAFF_SETTLEMENT_ERRORS.FORBIDDEN);
  }

  private batchInScope(
    scope: StaffBatchScope,
    batch: { beneficiaryType: string; beneficiaryKey: string },
  ): boolean {
    if (scope.kind === 'HQ') return true;
    if (scope.kind === 'DEALER') {
      return batch.beneficiaryType === 'DEALER' && scope.keys.includes(batch.beneficiaryKey);
    }
    if (scope.kind === 'STORE') {
      return batch.beneficiaryType === 'STORE' && scope.keys.includes(batch.beneficiaryKey);
    }
    return batch.beneficiaryType === 'BEAUTICIAN' && scope.keys.includes(batch.beneficiaryKey);
  }

  private async loadScopedLedgers(scope: StaffBatchScope, staff: StaffIdentity): Promise<any[]> {
    if (scope.kind === 'HQ') {
      return this.prisma.profitSharingLedger.findMany({
        where: { status: { not: 'VOID' } },
      });
    }
    if (scope.kind === 'DEALER') {
      return this.prisma.profitSharingLedger.findMany({
        where: {
          status: { not: 'VOID' },
          dealerExternalId: staff.dealerId,
          dealerAmountFen: { gt: 0 },
        },
      });
    }
    if (scope.kind === 'STORE') {
      const or: Record<string, any>[] = [];
      if (scope.storeIds.length > 0) or.push({ storeId: { in: scope.storeIds } });
      if (scope.numbers.length > 0) {
        or.push({ storeId: null, storeExternalId: { in: scope.numbers } });
      }
      if (or.length === 0) return [];
      return this.prisma.profitSharingLedger.findMany({
        where: { status: { not: 'VOID' }, OR: or, storeAmountFen: { gt: 0 } },
      });
    }
    if (scope.numbers.length === 0) return [];
    return this.prisma.profitSharingLedger.findMany({
      where: {
        status: { not: 'VOID' },
        beauticianExternalId: { in: scope.numbers },
        beauticianAmountFen: { gt: 0 },
      },
    });
  }

  private async computeSummaryForScope(
    scope: StaffBatchScope,
    staff: StaffIdentity,
  ): Promise<StaffSettlementBatchSummary> {
    const ledgers = await this.loadScopedLedgers(scope, staff);
    const summary: StaffSettlementBatchSummary = {
      pendingAmountFen: 0,
      inBatchAmountFen: 0,
      settledAmountFen: 0,
      pendingOrderCount: 0,
    };
    if (ledgers.length === 0) return summary;
    const ledgerIds = ledgers.map((l: any) => l.id);
    const itemsMap = await loadItemsWithBatchesForLedgers(this.prisma, ledgerIds);
    const orderStatusMap = await loadOrderStatusMapForLedgers(this.prisma, ledgers);
    const types: ProfitSharingBatchBeneficiary[] =
      scope.kind === 'HQ'
        ? BATCH_BENEFICIARY_TYPES
        : scope.kind === 'DEALER'
          ? ['DEALER']
          : scope.kind === 'STORE'
            ? ['STORE']
            : ['BEAUTICIAN'];
    for (const ledger of ledgers) {
      const states = deriveLedgerShareStates(ledger, itemsMap.get(ledger.id) ?? [], orderStatusMap);
      let hasPending = false;
      for (const type of types) {
        const amount = extractPositiveShares(ledger).find((s) => s.type === type)?.amountFen ?? 0;
        if (amount <= 0) continue;
        const state =
          type === 'DEALER'
            ? states.dealerSettleState
            : type === 'STORE'
              ? states.storeSettleState
              : states.beauticianSettleState;
        if (state === 'SETTLED') summary.settledAmountFen += amount;
        else if (state === 'IN_BATCH') {
          summary.inBatchAmountFen += amount;
          hasPending = true;
        } else if (state === 'PENDING') {
          summary.pendingAmountFen += amount;
          hasPending = true;
        }
      }
      if (hasPending) summary.pendingOrderCount += 1;
    }
    return summary;
  }

  // ============================================
  // 流水详情
  // ============================================

  async getLedgerDetailForStaff(
    staff: StaffIdentity,
    ledgerId: string,
  ): Promise<StaffProfitSharingLedgerDetail> {
    const ledger = await this.prisma.profitSharingLedger.findUnique({
      where: { id: ledgerId },
    });
    if (!ledger) {
      throw new BusinessException({
        message: '分账记录不存在',
        errorCode: STAFF_SETTLEMENT_ERRORS.LEDGER_NOT_FOUND,
        statusCode: 404,
      });
    }

    const viewerRole = await this.resolveViewerRole(staff, ledger);
    const [dealerName, storeName, beauticianName] = await Promise.all([
      this.resolveDealerName(ledger.dealerId, ledger.dealerExternalId),
      this.resolveStoreName(ledger.storeId),
      this.resolveBeauticianName(ledger.beauticianExternalId),
    ]);

    const itemsMap = await loadItemsWithBatchesForLedgers(this.prisma, [ledger.id]);
    const orderStatusMap = await loadOrderStatusMapForLedgers(this.prisma, [ledger as any]);
    const states = deriveLedgerShareStates(
      ledger as any,
      itemsMap.get(ledger.id) ?? [],
      orderStatusMap,
    );

    const viewerAmountFen =
      viewerRole === 'DEALER'
        ? ledger.dealerAmountFen
        : viewerRole === 'STORE'
          ? ledger.storeAmountFen
          : viewerRole === 'BEAUTICIAN'
            ? ledger.beauticianAmountFen
            : null;

    const shareSettleState: ProfitSharingShareSettleState | null =
      viewerRole === 'DEALER'
        ? states.dealerSettleState
        : viewerRole === 'STORE'
          ? states.storeSettleState
          : viewerRole === 'BEAUTICIAN'
            ? states.beauticianSettleState
            : null;
    const shareBatchNo =
      viewerRole === 'DEALER'
        ? states.dealerBatchNo
        : viewerRole === 'STORE'
          ? states.storeBatchNo
          : viewerRole === 'BEAUTICIAN'
            ? states.beauticianBatchNo
            : null;

    let compatibleStatus: StaffProfitSharingLedgerDetail['status'];
    if (ledger.status === 'VOID') {
      compatibleStatus = 'VOID';
    } else if (viewerRole === 'HQ') {
      compatibleStatus = isLedgerFullySettled(ledger as any, states)
        ? 'SETTLED_OFFLINE'
        : 'PENDING';
    } else {
      compatibleStatus = shareSettleState === 'SETTLED' ? 'SETTLED_OFFLINE' : 'PENDING';
    }

    return {
      id: ledger.id,
      orderNo: ledger.orderNo,
      source: ledger.source as unknown as string,
      status: compatibleStatus,
      calcBaseFen: ledger.calcBaseFen,
      dealerRateBps: ledger.dealerRateBps,
      dealerAmountFen: ledger.dealerAmountFen,
      storeRateBps: ledger.storeRateBps,
      storeAmountFen: ledger.storeAmountFen,
      beauticianRateBps: ledger.beauticianRateBps ?? 0,
      beauticianAmountFen: ledger.beauticianAmountFen ?? 0,
      brandAmountFen: ledger.brandAmountFen,
      dealerName,
      storeName,
      beauticianName,
      recordedAt: ledger.recordedAt.toISOString(),
      settledAt: ledger.settledAt ? ledger.settledAt.toISOString() : null,
      settleNote: ledger.settleNote ?? null,
      viewerRole,
      viewerAmountFen,
      shareSettleState,
      shareBatchNo,
    };
  }

  private async resolveViewerRole(
    staff: StaffIdentity,
    ledger: {
      dealerExternalId: number | null;
      storeExternalId: number | null;
      storeId: string | null;
      beauticianExternalId: number | null;
    },
  ): Promise<StaffProfitSharingViewerRole> {
    if (staff.scope === 'HQ') return 'HQ';

    if (staff.scope === 'DEALER') {
      if (ledger.dealerExternalId != null && ledger.dealerExternalId === staff.dealerId) {
        return 'DEALER';
      }
      throw new ForbiddenBusinessException('无权查看该分账', STAFF_SETTLEMENT_ERRORS.FORBIDDEN);
    }

    if (staff.scope === 'STORE') {
      if (ledger.storeExternalId != null && ledger.storeExternalId === staff.dealerId) {
        return 'STORE';
      }
      const storeStaff = await this.prisma.storeStaff.findUnique({
        where: { externalId: staff.staffExtId },
        select: { storeId: true },
      });
      if (storeStaff?.storeId && ledger.storeId === storeStaff.storeId) {
        return 'STORE';
      }
      throw new ForbiddenBusinessException('无权查看该分账', STAFF_SETTLEMENT_ERRORS.FORBIDDEN);
    }

    if (staff.scope === 'SELF') {
      if (ledger.beauticianExternalId != null && (staff.identities ?? []).includes('expert')) {
        const account = await this.prisma.staffAccount.findUnique({
          where: { id: staff.accountId },
          select: { identities: true },
        });
        const expertExtIds = parseExpertExtIds(account?.identities);
        if (
          ledger.beauticianExternalId === staff.staffExtId ||
          expertExtIds.includes(ledger.beauticianExternalId)
        ) {
          return 'BEAUTICIAN';
        }
      }
      throw new ForbiddenBusinessException('无权查看该分账', STAFF_SETTLEMENT_ERRORS.FORBIDDEN);
    }

    throw new ForbiddenBusinessException('无权查看该分账', STAFF_SETTLEMENT_ERRORS.FORBIDDEN);
  }

  private async resolveDealerName(
    dealerId: string | null,
    dealerExternalId: number | null,
  ): Promise<string | null> {
    if (dealerId) {
      const dealer = await this.prisma.dealer.findUnique({
        where: { id: dealerId },
        select: { name: true },
      });
      if (dealer?.name) return dealer.name;
    }
    if (dealerExternalId != null) {
      const dealer = await this.prisma.dealer.findUnique({
        where: { externalId: dealerExternalId },
        select: { name: true },
      });
      if (dealer?.name) return dealer.name;
    }
    return null;
  }

  private async resolveStoreName(storeId: string | null): Promise<string | null> {
    if (!storeId) return null;
    const store = await this.prisma.store.findUnique({
      where: { id: storeId },
      select: { name: true },
    });
    return store?.name ?? null;
  }

  private async resolveBeauticianName(beauticianExternalId: number | null): Promise<string | null> {
    if (beauticianExternalId == null) return null;
    const staff = await this.prisma.storeStaff.findUnique({
      where: { externalId: beauticianExternalId },
      select: { name: true },
    });
    return staff?.name ?? null;
  }
}
