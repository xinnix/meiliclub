import { Injectable, Logger } from '@nestjs/common';
import type { ProfitSharingLedger } from '@meiliclub/database';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { getNotifyRule, type ProfitSharingNotifyRole } from './notify-template';
import { NotifyService } from './notify.service';

export type { ProfitSharingNotifyRole } from './notify-template';

/** 经销商负责人角色口径（机器键与中文标签并存，见 staffapp/utils/staff-roles.ts） */
export const DEALER_OWNER_ROLES = ['dealer_op', '经销商负责人'];
/** 门店店长角色口径（机器键与中文标签并存） */
export const STORE_MANAGER_ROLES = ['store_manager', '门店店长'];

export type ProfitSharingLedgerNotifyInput = Pick<
  ProfitSharingLedger,
  | 'id'
  | 'orderNo'
  | 'dealerExternalId'
  | 'storeExternalId'
  | 'beauticianExternalId'
  | 'dealerAmountFen'
  | 'storeAmountFen'
  | 'beauticianAmountFen'
  | 'orderId'
> & { status: string };

interface StaffRecipientRow {
  id: string;
  wecomUserid: string | null;
  scope: string;
  roles: unknown;
}

function parseRoles(roles: unknown): string[] {
  if (!Array.isArray(roles)) return [];
  return roles.filter((role): role is string => typeof role === 'string');
}

function hasAnyRole(roles: unknown, targets: string[]): boolean {
  return parseRoles(roles).some((role) => targets.includes(role));
}

/**
 * 分账记账通知派发（2026-12-23 item 121）：
 * 记账流水新建成功后，给经销商负责人 / 门店店长各发一条企微应用消息模板卡片，
 * 点击打开 staffapp 分账详情页。全量 try/catch，通知异常绝不影响记账与订单完成。
 */
@Injectable()
export class ProfitSharingNotifyService {
  private readonly logger = new Logger(ProfitSharingNotifyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly notify: NotifyService,
  ) {}

  /** 记账流水新建后派发企微分账通知；全量 try/catch，绝不抛出 */
  async notifyLedgerRecorded(ledger: ProfitSharingLedgerNotifyInput): Promise<void> {
    try {
      const rule = getNotifyRule('STAFF.PROFIT_SHARING_RECORDED');
      if (!rule) return;

      if (ledger.dealerExternalId != null && ledger.dealerAmountFen > 0) {
        const recipients = await this.resolveDealerRecipients(ledger.dealerExternalId);
        await this.dispatchToRecipients(rule, ledger, recipients, 'DEALER', ledger.dealerAmountFen);
      }

      if (ledger.storeExternalId != null && ledger.storeAmountFen > 0) {
        const recipients = await this.resolveStoreRecipients(ledger.storeExternalId);
        await this.dispatchToRecipients(rule, ledger, recipients, 'STORE', ledger.storeAmountFen);
      }

      if (ledger.beauticianExternalId != null && ledger.beauticianAmountFen > 0) {
        const recipients = await this.resolveBeauticianRecipients(ledger.beauticianExternalId);
        await this.dispatchToRecipients(
          rule,
          ledger,
          recipients,
          'BEAUTICIAN',
          ledger.beauticianAmountFen,
        );
      }
    } catch (err) {
      this.logger.warn(
        `分账记账通知派发失败（不影响记账）ledger=${ledger.id} order=${ledger.orderNo}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /** 经销商负责人：roles 命中 dealer_op/经销商负责人 或 scope=DEALER；筛不到回退 scope=DEALER */
  private async resolveDealerRecipients(dealerExternalId: number): Promise<StaffRecipientRow[]> {
    const candidates = await this.prisma.staffAccount.findMany({
      where: { dealerId: dealerExternalId, isStore: false, isActive: true },
      select: { id: true, wecomUserid: true, scope: true, roles: true },
    });
    const byRole = candidates.filter(
      (row) => row.scope === 'DEALER' || hasAnyRole(row.roles, DEALER_OWNER_ROLES),
    );
    if (byRole.length > 0) return byRole;
    return candidates.filter((row) => row.scope === 'DEALER');
  }

  /**
   * 门店店长：scope=STORE 且 roles 命中 store_manager/门店店长；
   * roles 筛不到时回退该门店下 scope=STORE 的活跃账号。
   */
  private async resolveStoreRecipients(storeExternalId: number): Promise<StaffRecipientRow[]> {
    const candidates = await this.prisma.staffAccount.findMany({
      where: { dealerId: storeExternalId, isStore: true, isActive: true },
      select: { id: true, wecomUserid: true, scope: true, roles: true },
    });
    const byRole = candidates.filter(
      (row) => row.scope === 'STORE' && hasAnyRole(row.roles, STORE_MANAGER_ROLES),
    );
    if (byRole.length > 0) return byRole;
    return candidates.filter((row) => row.scope === 'STORE');
  }

  /**
   * 美容师接收人：① beauticianExternalId → StoreStaff(externalId) → Employee.wecomUserid；
   * ② 兜底 StaffAccount：staffExtId 或 identities 含 {type:'expert',extId} 命中，isActive、带 wecomUserid。
   * ① 未配对员工或员工缺 wecomUserid 时回落 ②（② 也筛不到时保留 ① 结果以记录 SKIPPED 便于排查）。
   */
  private async resolveBeauticianRecipients(
    beauticianExternalId: number,
  ): Promise<StaffRecipientRow[]> {
    let employeeRecipient: StaffRecipientRow | null = null;
    try {
      const storeStaff = await this.prisma.storeStaff.findUnique({
        where: { externalId: beauticianExternalId },
        select: { employee: { select: { id: true, wecomUserid: true } } },
      });
      const employee = storeStaff?.employee;
      if (employee) {
        employeeRecipient = {
          id: employee.id,
          wecomUserid: employee.wecomUserid ?? null,
          scope: 'SELF',
          roles: [],
        };
        if (employee.wecomUserid) return [employeeRecipient];
      }
    } catch (err) {
      this.logger.warn(
        `美容师 StoreStaff/Employee 解析失败（回落 StaffAccount）externalId=${beauticianExternalId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    const accounts = await this.prisma.staffAccount.findMany({
      where: {
        isActive: true,
        OR: [
          { staffExtId: beauticianExternalId },
          { identities: { array_contains: { type: 'expert', extId: beauticianExternalId } } },
        ],
      },
      select: { id: true, wecomUserid: true, scope: true, roles: true },
    });
    if (accounts.length > 0) {
      const withWecom = accounts.filter((row) => row.wecomUserid);
      return withWecom.length > 0 ? withWecom : accounts;
    }
    return employeeRecipient ? [employeeRecipient] : [];
  }

  private async dispatchToRecipients(
    rule: NonNullable<ReturnType<typeof getNotifyRule>>,
    ledger: ProfitSharingLedgerNotifyInput,
    recipients: StaffRecipientRow[],
    role: ProfitSharingNotifyRole,
    amountFen: number,
  ): Promise<void> {
    if (recipients.length === 0) {
      this.logger.warn(
        `分账记账通知无接收人 ledger=${ledger.id} order=${ledger.orderNo} role=${role}`,
      );
      // 无接收人也落一条 SKIPPED 记录（error=SKIPPED_NO_RECIPIENT），供管理端「通知推送记录」排查
      const card = rule.buildCard({
        vars: {
          ledgerId: ledger.id,
          orderNo: ledger.orderNo,
          role,
          amountFen,
          status: ledger.status,
        },
        settings: this.settings,
      });
      await this.notify.dispatch({
        bizType: rule.bizType,
        recipientType: rule.recipientType,
        recipientId: `no-recipient:${role}`,
        wecomUserid: null,
        title: card.title,
        body: card.body,
        linkAppid: card.appid,
        linkPage: card.page,
        payload: {
          ledgerId: ledger.id,
          orderId: ledger.orderId,
          role,
          accountId: null,
          amountFen,
        },
        dedupeKey: `${rule.bizType}:${ledger.id}:${role}:no-recipient`,
        skipReason: 'SKIPPED_NO_RECIPIENT',
      });
      return;
    }
    // 同角色内同一企微只发一条（多员工账号共用同一企微时去重，保留第一个 recipient）；
    // 缺 wecomUserid 的账号仍逐条落 SKIPPED 便于排查。
    const seenWecomUserids = new Set<string>();
    for (const account of recipients) {
      const wecomUserid = account.wecomUserid ?? null;
      if (wecomUserid) {
        if (seenWecomUserids.has(wecomUserid)) continue;
        seenWecomUserids.add(wecomUserid);
      }
      const card = rule.buildCard({
        vars: {
          ledgerId: ledger.id,
          orderNo: ledger.orderNo,
          role,
          amountFen,
          status: ledger.status,
        },
        settings: this.settings,
      });
      await this.notify.dispatch({
        bizType: rule.bizType,
        recipientType: rule.recipientType,
        recipientId: account.id,
        wecomUserid,
        title: card.title,
        body: card.body,
        linkAppid: card.appid,
        linkPage: card.page,
        payload: {
          ledgerId: ledger.id,
          orderId: ledger.orderId,
          role,
          accountId: account.id,
          amountFen,
        },
        dedupeKey: `${rule.bizType}:${ledger.id}:${role}:${account.id}`,
        skipReason: wecomUserid ? null : 'SKIPPED_NO_WECOM_USERID',
      });
    }
  }
}
