import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { BusinessException, ForbiddenBusinessException } from '../../../core/exceptions';
import type { StaffIdentity } from '../staff.tokens';

export const STAFF_SETTLEMENT_ERRORS = {
  LEDGER_NOT_FOUND: 'STAFF_SETTLEMENT_LEDGER_NOT_FOUND',
  FORBIDDEN: 'STAFF_SETTLEMENT_FORBIDDEN',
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
}

/** 解析 staff_accounts.identities Json 中的 expert extId 列表（脏数据收敛为空） */
function parseExpertExtIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const item of raw) {
    const parsed = item as { type?: unknown; extId?: unknown } | null;
    if (parsed && parsed.type === 'expert' && typeof parsed.extId === 'number') {
      out.push(parsed.extId);
    }
  }
  return out;
}

/**
 * 员工端分账详情只读服务（GET /api/staff/settlement/ledger/:id）。
 * 权限按 StaffIdentity（不走后台 settlement:read）：
 * - HQ：任意流水放行
 * - DEALER：ledger.dealerExternalId === staff.dealerId
 * - STORE：ledger.storeExternalId === staff.dealerId，或 StoreStaff.externalId=staffExtId 配对到门店且 ledger.storeId === storeId
 * - SELF（identities 含 expert）：ledger.beauticianExternalId 与本人映射匹配（identities expert extId 或 staffExtId 双域）
 * - 其他：403
 */
@Injectable()
export class StaffSettlementService {
  constructor(private readonly prisma: PrismaService) {}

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

    const viewerAmountFen =
      viewerRole === 'DEALER'
        ? ledger.dealerAmountFen
        : viewerRole === 'STORE'
          ? ledger.storeAmountFen
          : viewerRole === 'BEAUTICIAN'
            ? ledger.beauticianAmountFen
            : null;

    return {
      id: ledger.id,
      orderNo: ledger.orderNo,
      source: ledger.source as unknown as string,
      status: ledger.status as unknown as StaffProfitSharingLedgerDetail['status'],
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
