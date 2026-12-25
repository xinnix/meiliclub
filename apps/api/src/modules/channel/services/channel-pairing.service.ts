import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { BusinessException } from '../../../core/exceptions';

export const CHANNEL_PAIRING_ERRORS = {
  STAFF_NOT_FOUND: 'CHANNEL_PAIRING_STAFF_NOT_FOUND',
  EMPLOYEE_NOT_FOUND: 'CHANNEL_PAIRING_EMPLOYEE_NOT_FOUND',
} as const;

export type UnpairedReason =
  | 'NO_PHONE'
  | 'NO_EMPLOYEE_MATCH'
  | 'AMBIGUOUS_PHONE'
  | 'MATCH_AVAILABLE'; // 手机号已唯一命中，等自动配对执行

export interface UnpairedStaffItem {
  id: string;
  name: string;
  phone: string | null;
  storeId: string | null;
  reason: UnpairedReason;
}

export interface PairingReport {
  staffTotal: number;
  pairedTotal: number;
  unpairedTotal: number;
  /** 未配对明细（含原因：无手机号 / 手机号未命中员工 / 同号多员工） */
  unpaired: UnpairedStaffItem[];
}

export interface AutoPairResult {
  /** 本次新配对成功的美容师数 */
  paired: number;
  report: PairingReport;
}

/**
 * 命中方式：
 * - AUTO_PHONE：手机号唯一命中（autoPair）；
 * - AUTO_WECOM_LOGIN：员工企微登录换会话时按 wecomUserid + expert extId 自动配对（StaffSessionService）；
 * - MANUAL：后台手工指认（配对表不记录来源，无法区分时按手机号 / 企微登录身份是否一致推断）。
 */
export type PairingMatchType = 'AUTO_PHONE' | 'AUTO_WECOM_LOGIN' | 'MANUAL';

export interface PairedStaffItem {
  id: string;
  name: string;
  phone: string | null;
  storeId: string | null;
  storeName: string | null;
  employee: { id: string; name: string; wecomUserid: string; phone: string | null };
  matchType: PairingMatchType;
}

export interface PairingList {
  staffTotal: number;
  pairedTotal: number;
  unpairedTotal: number;
  /** 已配对明细（含命中方式） */
  paired: PairedStaffItem[];
  /** 未配对明细（含原因与门店名） */
  unpaired: Array<UnpairedStaffItem & { storeName: string | null }>;
}

/** 解析 StaffAccount.identities Json 中的 expert extId 列表（口径同 staff-settlement.parseExpertExtIds，脏数据收敛为空） */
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
 * 美容师 ↔ 企微成员自动配对（A-P3 渠道地基）：
 * 钥匙 = 手机号（StoreStaff.phone ↔ Employee.phone）。只处理 isActive 且尚未配对的美容师，
 * 同号多员工视为歧义跳过并进报表（不猜），配不上的等 admin 手工指认（C4 UI）。
 * 手机号来源：EmployeeService.syncPhonesFromWecom（企微通讯录 user/get，需读取权限）。
 */
@Injectable()
export class ChannelPairingService {
  private readonly logger = new Logger(ChannelPairingService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** 自动配对一轮，返回本次配对数与「已配对/未配对」报表 */
  async autoPair(): Promise<AutoPairResult> {
    const candidates = await this.prisma.storeStaff.findMany({
      where: { isActive: true, employeeId: null, phone: { not: null } },
      select: { id: true, name: true, phone: true },
    });

    const phones = [...new Set(candidates.map((c) => c.phone).filter(Boolean) as string[])];
    const employees = phones.length
      ? await this.prisma.employee.findMany({
          where: { phone: { in: phones } },
          select: { id: true, phone: true },
        })
      : [];
    const byPhone = new Map<string, string[]>();
    for (const employee of employees) {
      if (!employee.phone) continue;
      const ids = byPhone.get(employee.phone) ?? [];
      ids.push(employee.id);
      byPhone.set(employee.phone, ids);
    }

    let paired = 0;
    for (const staff of candidates) {
      const employeeIds = byPhone.get(staff.phone as string) ?? [];
      if (employeeIds.length !== 1) continue; // 未命中 / 歧义留给报表与人工指认
      // updateMany + employeeId: null：并发下不覆盖 admin 手工指认
      const result = await this.prisma.storeStaff.updateMany({
        where: { id: staff.id, employeeId: null },
        data: { employeeId: employeeIds[0] },
      });
      if (result.count > 0) paired++;
    }

    if (paired > 0) this.logger.log(`美容师自动配对: 本次配对 ${paired} 人（手机号命中）`);
    return { paired, report: await this.getReport() };
  }

  /** 配对报表：在册美容师的已配对/未配对明细（管理端只读） */
  async getReport(): Promise<PairingReport> {
    const staff = await this.prisma.storeStaff.findMany({
      where: { isActive: true },
      select: { id: true, name: true, phone: true, storeId: true, employeeId: true },
      orderBy: [{ storeId: 'asc' }, { name: 'asc' }],
    });

    const phones = [...new Set(staff.map((s) => s.phone).filter(Boolean) as string[])];
    const employees = phones.length
      ? await this.prisma.employee.findMany({
          where: { phone: { in: phones } },
          select: { id: true, phone: true },
        })
      : [];
    const byPhone = new Map<string, string[]>();
    for (const employee of employees) {
      if (!employee.phone) continue;
      const ids = byPhone.get(employee.phone) ?? [];
      ids.push(employee.id);
      byPhone.set(employee.phone, ids);
    }

    const unpaired: UnpairedStaffItem[] = [];
    let pairedTotal = 0;
    for (const item of staff) {
      if (item.employeeId) {
        pairedTotal++;
        continue;
      }
      unpaired.push({
        id: item.id,
        name: item.name,
        phone: item.phone,
        storeId: item.storeId,
        reason: this.unpairedReason(item.phone, byPhone),
      });
    }

    return {
      staffTotal: staff.length,
      pairedTotal,
      unpairedTotal: unpaired.length,
      unpaired,
    };
  }

  /** 管理端配对列表：已配对明细（含命中方式）+ 未配对明细（含原因） */
  async getPairingList(): Promise<PairingList> {
    const staff = await this.prisma.storeStaff.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        phone: true,
        storeId: true,
        externalId: true,
        employeeId: true,
        store: { select: { name: true } },
        employee: { select: { id: true, name: true, wecomUserid: true, phone: true } },
      },
      orderBy: [{ storeId: 'asc' }, { name: 'asc' }],
    });

    // AUTO_WECOM_LOGIN 推断需要：企微登录配对=员工 wecomUserid 对应的 StaffAccount 里
    // 存在 expert extId === StoreStaff.externalId 的影子行（零迁移反查，不额外记来源列）。
    const wecomLoginCandidateUserids = [
      ...new Set(
        staff
          .filter(
            (s) =>
              s.employee &&
              s.employee.wecomUserid &&
              !(s.phone && s.employee.phone && s.phone === s.employee.phone),
          )
          .map((s) => s.employee!.wecomUserid),
      ),
    ];
    const wecomExpertExtIdsByUserid = new Map<string, Set<number>>();
    if (wecomLoginCandidateUserids.length) {
      const accounts = await this.prisma.staffAccount.findMany({
        where: { wecomUserid: { in: wecomLoginCandidateUserids } },
        select: { wecomUserid: true, identities: true },
      });
      for (const account of accounts) {
        if (!account.wecomUserid) continue;
        const expertExtIds = parseExpertExtIds(account.identities);
        if (!expertExtIds.length) continue;
        const set = wecomExpertExtIdsByUserid.get(account.wecomUserid) ?? new Set<number>();
        for (const id of expertExtIds) set.add(id);
        wecomExpertExtIdsByUserid.set(account.wecomUserid, set);
      }
    }

    // 未配对原因需要手机号 → 员工映射（与报表口径一致）
    const unpairedPhones = [
      ...new Set(staff.filter((s) => !s.employeeId && s.phone).map((s) => s.phone as string)),
    ];
    const employees = unpairedPhones.length
      ? await this.prisma.employee.findMany({
          where: { phone: { in: unpairedPhones } },
          select: { id: true, phone: true },
        })
      : [];
    const byPhone = new Map<string, string[]>();
    for (const employee of employees) {
      if (!employee.phone) continue;
      const ids = byPhone.get(employee.phone) ?? [];
      ids.push(employee.id);
      byPhone.set(employee.phone, ids);
    }

    const paired: PairedStaffItem[] = [];
    const unpaired: Array<UnpairedStaffItem & { storeName: string | null }> = [];
    for (const item of staff) {
      if (item.employee) {
        paired.push({
          id: item.id,
          name: item.name,
          phone: item.phone,
          storeId: item.storeId,
          storeName: item.store?.name ?? null,
          employee: item.employee,
          matchType: this.inferMatchType(
            item,
            wecomExpertExtIdsByUserid.get(item.employee.wecomUserid),
          ),
        });
        continue;
      }
      unpaired.push({
        id: item.id,
        name: item.name,
        phone: item.phone,
        storeId: item.storeId,
        storeName: item.store?.name ?? null,
        reason: this.unpairedReason(item.phone, byPhone),
      });
    }

    return {
      staffTotal: staff.length,
      pairedTotal: paired.length,
      unpairedTotal: unpaired.length,
      paired,
      unpaired,
    };
  }

  /** 手工指认/改配：美容师 ↔ 企微成员 */
  async assign(staffId: string, employeeId: string) {
    const staff = await this.prisma.storeStaff.findUnique({
      where: { id: staffId },
      select: { id: true, isActive: true },
    });
    if (!staff || !staff.isActive) {
      throw new BusinessException({
        message: '美容师不存在或已停用',
        errorCode: CHANNEL_PAIRING_ERRORS.STAFF_NOT_FOUND,
      });
    }
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, isActive: true },
    });
    if (!employee || !employee.isActive) {
      throw new BusinessException({
        message: '员工不存在或已停用',
        errorCode: CHANNEL_PAIRING_ERRORS.EMPLOYEE_NOT_FOUND,
      });
    }
    return this.prisma.storeStaff.update({
      where: { id: staffId },
      data: { employeeId },
      select: { id: true, name: true, employeeId: true },
    });
  }

  /** 手工维护员工手机号（配对钥匙；null = 清空） */
  async setEmployeePhone(employeeId: string, phone: string | null) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true },
    });
    if (!employee) {
      throw new BusinessException({
        message: '员工不存在',
        errorCode: CHANNEL_PAIRING_ERRORS.EMPLOYEE_NOT_FOUND,
      });
    }
    return this.prisma.employee.update({
      where: { id: employeeId },
      data: { phone: phone || null },
      select: { id: true, name: true, wecomUserid: true, phone: true },
    });
  }

  /**
   * 命中方式推断（配对表不记录来源，按数据特征保守区分）：
   * 1. 手机号一致 → AUTO_PHONE；
   * 2. 否则，若配对员工的 wecomUserid 在 StaffAccount 中存在 expert extId === StoreStaff.externalId
   *    的企微登录影子行 → AUTO_WECOM_LOGIN（该美容师确曾以企微登录身份换会话，配对钥匙正是这条 userid）；
   * 3. 其余视为 MANUAL。
   */
  private inferMatchType(
    item: {
      phone: string | null;
      externalId: number;
      employee: { phone: string | null; wecomUserid: string };
    },
    wecomExpertExtIds: Set<number> | undefined,
  ): PairingMatchType {
    if (item.phone && item.employee.phone && item.phone === item.employee.phone) {
      return 'AUTO_PHONE';
    }
    if (wecomExpertExtIds?.has(item.externalId)) {
      return 'AUTO_WECOM_LOGIN';
    }
    return 'MANUAL';
  }

  private unpairedReason(phone: string | null, byPhone: Map<string, string[]>): UnpairedReason {
    if (!phone) return 'NO_PHONE';
    const matches = byPhone.get(phone) ?? [];
    if (matches.length === 0) return 'NO_EMPLOYEE_MATCH';
    if (matches.length > 1) return 'AMBIGUOUS_PHONE';
    return 'MATCH_AVAILABLE';
  }
}
