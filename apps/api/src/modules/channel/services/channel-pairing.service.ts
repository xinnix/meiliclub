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
  | 'AMBIGUOUS_PERSON'
  | 'AMBIGUOUS_WECOM_ID'
  | 'EMPLOYEE_OCCUPIED'
  | 'MATCH_AVAILABLE'; // 唯一命中且员工空闲，等自动配对执行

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
  /** 未配对/冲突明细（含原因：无手机号 / 未命中员工 / 多命中歧义 / 员工已被占用） */
  unpaired: UnpairedStaffItem[];
}

export interface AutoPairResult {
  /** 本次新配对成功的美容师数 */
  paired: number;
  report: PairingReport;
}

/**
 * 命中方式：
 * - AUTO_PERSON：人员主档 person_ext_id 唯一命中（autoPair 首选；员工未被占用）；
 * - AUTO_WECOM_ID：企微 userid 唯一命中（autoPair 次选；员工未被占用）；
 * - AUTO_PHONE：手机号唯一命中（autoPair 兜底，兼容旧数据）；
 * - AUTO_WECOM_LOGIN：员工企微登录换会话时按 wecomUserid + expert extId 自动配对（StaffSessionService）；
 * - MANUAL：后台手工指认（配对表不记录来源，无法区分时按 personExtId / wecomUserid / 手机号 / 企微登录身份是否一致推断）。
 */
export type PairingMatchType =
  | 'AUTO_PERSON'
  | 'AUTO_WECOM_ID'
  | 'AUTO_PHONE'
  | 'AUTO_WECOM_LOGIN'
  | 'MANUAL';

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
  /** 未配对/冲突明细（含原因与门店名） */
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

/** 员工命中候选：occupied = 已被其他 StoreStaff 配对占用 */
interface EmployeeMatch {
  id: string;
  occupied: boolean;
}

interface MatchMaps {
  byPerson: Map<number, EmployeeMatch[]>;
  byWecom: Map<string, EmployeeMatch[]>;
  byPhone: Map<string, EmployeeMatch[]>;
}

/**
 * 美容师 ↔ 企微成员自动配对（A-P3 渠道地基；组织人员主数据收口 P0）：
 * 口径：Mono 是组织/人员唯一真理源；personExtId 为跨系统主键，wecomUserid 为身份属性。
 * 优先级：personExtId 唯一命中 → wecomUserid 唯一命中 → 手机号兜底（兼容旧数据）。
 * 仅唯一命中且 Employee 未被其他 StoreStaff 占用时才配对；多命中/已占用不猜，进未配对冲突清单。
 * 手工指认（MANUAL）仍可覆盖。
 */
@Injectable()
export class ChannelPairingService {
  private readonly logger = new Logger(ChannelPairingService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** 自动配对一轮，返回本次配对数与「已配对/未配对」报表 */
  async autoPair(): Promise<AutoPairResult> {
    const candidates = await this.prisma.storeStaff.findMany({
      where: {
        isActive: true,
        employeeId: null,
        OR: [
          { phone: { not: null } },
          { personExtId: { not: null } },
          { wecomUserid: { not: null } },
        ],
      },
      select: { id: true, name: true, phone: true, personExtId: true, wecomUserid: true },
    });

    const maps = await this.loadMatchMaps(candidates);

    let paired = 0;
    let pairedByPhone = 0;
    let pairedByPerson = 0;
    let pairedByWecom = 0;
    /** 本轮已配对出去的员工（防多条美容师同 personExtId/wecomUserid 重复配对同一个人） */
    const pairedEmployeeIds = new Set<string>();
    for (const staff of candidates) {
      const hit = this.resolveAutoPairHit(staff, maps, pairedEmployeeIds);
      if (!hit) continue; // 未命中 / 歧义 / 员工已被占用：留给报表与人工指认
      // updateMany + employeeId: null：并发下不覆盖 admin 手工指认
      const result = await this.prisma.storeStaff.updateMany({
        where: { id: staff.id, employeeId: null },
        data: { employeeId: hit.employeeId },
      });
      if (result.count > 0) {
        paired++;
        pairedEmployeeIds.add(hit.employeeId);
        if (hit.by === 'phone') pairedByPhone++;
        else if (hit.by === 'person') pairedByPerson++;
        else pairedByWecom++;
      }
    }

    if (paired > 0) {
      this.logger.log(
        `美容师自动配对: 本次配对 ${paired} 人（人员主档 ${pairedByPerson} 人 / 企微 userid ${pairedByWecom} 人 / 手机号 ${pairedByPhone} 人）`,
      );
    }
    return { paired, report: await this.getReport() };
  }

  /**
   * 单个美容师的自动配对判定（唯一命中 + 员工未被占用；冲突/多命中一律不猜返回 null）：
   * 1. personExtId 命中：
   *    - 多员工 → 歧义跳过；单员工已被占用 → 跳过；单员工空闲 → 命中；
   *    - 未命中 → 继续下一优先级。
   * 2. wecomUserid 命中（同 1 口径）。
   * 3. 手机号兜底（同 1 口径，兼容旧数据）。
   */
  private resolveAutoPairHit(
    staff: {
      phone: string | null;
      personExtId: number | null;
      wecomUserid: string | null;
    },
    maps: MatchMaps,
    pairedEmployeeIds: Set<string>,
  ): { employeeId: string; by: 'person' | 'wecom' | 'phone' } | null {
    if (staff.personExtId != null) {
      const matches = maps.byPerson.get(staff.personExtId) ?? [];
      if (matches.length > 1) return null;
      if (matches.length === 1) {
        if (!this.isFree(matches[0], pairedEmployeeIds)) return null;
        return { employeeId: matches[0].id, by: 'person' };
      }
    }
    if (staff.wecomUserid) {
      const matches = maps.byWecom.get(staff.wecomUserid) ?? [];
      if (matches.length > 1) return null;
      if (matches.length === 1) {
        if (!this.isFree(matches[0], pairedEmployeeIds)) return null;
        return { employeeId: matches[0].id, by: 'wecom' };
      }
    }
    if (staff.phone) {
      const matches = maps.byPhone.get(staff.phone) ?? [];
      if (matches.length > 1) return null;
      if (matches.length === 1) {
        if (!this.isFree(matches[0], pairedEmployeeIds)) return null;
        return { employeeId: matches[0].id, by: 'phone' };
      }
    }
    return null;
  }

  /** 员工空闲（未被占用且本轮未被其他美容师配走） */
  private isFree(match: EmployeeMatch, pairedEmployeeIds: Set<string>): boolean {
    return !match.occupied && !pairedEmployeeIds.has(match.id);
  }

  /** 配对报表：在册美容师的已配对/未配对明细（管理端只读） */
  async getReport(): Promise<PairingReport> {
    const staff = await this.prisma.storeStaff.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        phone: true,
        personExtId: true,
        wecomUserid: true,
        storeId: true,
        employeeId: true,
      },
      orderBy: [{ storeId: 'asc' }, { name: 'asc' }],
    });

    const maps = await this.loadMatchMaps(
      staff
        .filter((s) => !s.employeeId)
        .map((s) => ({
          phone: s.phone,
          personExtId: s.personExtId,
          wecomUserid: s.wecomUserid,
        })),
    );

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
        reason: this.unpairedReason(item.phone, item.personExtId, item.wecomUserid, maps),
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
        personExtId: true,
        wecomUserid: true,
        storeId: true,
        externalId: true,
        employeeId: true,
        store: { select: { name: true } },
        employee: {
          select: { id: true, name: true, wecomUserid: true, phone: true, personExtId: true },
        },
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
              !(s.wecomUserid && s.wecomUserid === s.employee.wecomUserid) &&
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

    // 未配对原因需要手机号 / personExtId / wecomUserid → 员工映射（与报表口径一致）
    const maps = await this.loadMatchMaps(
      staff
        .filter((s) => !s.employeeId)
        .map((s) => ({
          phone: s.phone,
          personExtId: s.personExtId,
          wecomUserid: s.wecomUserid,
        })),
    );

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
        reason: this.unpairedReason(item.phone, item.personExtId, item.wecomUserid, maps),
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
   * 1. personExtId 一致（均非空）→ AUTO_PERSON；
   * 2. 否则 wecomUserid 一致（均非空）→ AUTO_WECOM_ID；
   * 3. 否则手机号一致 → AUTO_PHONE；
   * 4. 否则，若配对员工的 wecomUserid 在 StaffAccount 中存在 expert extId === StoreStaff.externalId
   *    的企微登录影子行 → AUTO_WECOM_LOGIN（该美容师确曾以企微登录身份换会话，配对钥匙正是这条 userid）；
   * 5. 其余视为 MANUAL。
   */
  private inferMatchType(
    item: {
      phone: string | null;
      personExtId: number | null;
      wecomUserid: string | null;
      externalId: number;
      employee: {
        phone: string | null;
        personExtId: number | null;
        wecomUserid: string;
      };
    },
    wecomExpertExtIds: Set<number> | undefined,
  ): PairingMatchType {
    if (
      item.personExtId != null &&
      item.employee.personExtId != null &&
      item.personExtId === item.employee.personExtId
    ) {
      return 'AUTO_PERSON';
    }
    if (
      item.wecomUserid &&
      item.employee.wecomUserid &&
      item.wecomUserid === item.employee.wecomUserid
    ) {
      return 'AUTO_WECOM_ID';
    }
    if (item.phone && item.employee.phone && item.phone === item.employee.phone) {
      return 'AUTO_PHONE';
    }
    if (wecomExpertExtIds?.has(item.externalId)) {
      return 'AUTO_WECOM_LOGIN';
    }
    return 'MANUAL';
  }

  /**
   * 按候选美容师的 personExtId / wecomUserid / phone 批量查员工并建匹配索引。
   * 每个命中值保留全部候选（配合 occupied 标记，匹配阶段据此判歧义/占用）。
   */
  private async loadMatchMaps(
    staff: Array<{
      phone: string | null;
      personExtId: number | null;
      wecomUserid: string | null;
    }>,
  ): Promise<MatchMaps> {
    const phones = [...new Set(staff.map((s) => s.phone).filter((v): v is string => !!v))];
    const personExtIds = [
      ...new Set(staff.map((s) => s.personExtId).filter((v): v is number => typeof v === 'number')),
    ];
    const wecomUserids = [
      ...new Set(staff.map((s) => s.wecomUserid).filter((v): v is string => !!v)),
    ];
    const empty: MatchMaps = {
      byPerson: new Map(),
      byWecom: new Map(),
      byPhone: new Map(),
    };
    if (!phones.length && !personExtIds.length && !wecomUserids.length) return empty;

    const employees = await this.prisma.employee.findMany({
      where: {
        OR: [
          ...(phones.length ? [{ phone: { in: phones } }] : []),
          ...(personExtIds.length ? [{ personExtId: { in: personExtIds } }] : []),
          ...(wecomUserids.length ? [{ wecomUserid: { in: wecomUserids } }] : []),
        ],
      },
      select: {
        id: true,
        phone: true,
        personExtId: true,
        wecomUserid: true,
        _count: { select: { storeStaffs: true } },
      },
    });
    const push = <K>(map: Map<K, EmployeeMatch[]>, key: K, match: EmployeeMatch) => {
      const list = map.get(key) ?? [];
      list.push(match);
      map.set(key, list);
    };
    for (const employee of employees) {
      const match: EmployeeMatch = {
        id: employee.id,
        occupied: (employee._count?.storeStaffs ?? 0) > 0,
      };
      if (employee.phone) push(empty.byPhone, employee.phone, match);
      if (employee.personExtId != null) push(empty.byPerson, employee.personExtId, match);
      if (employee.wecomUserid) push(empty.byWecom, employee.wecomUserid, match);
    }
    return empty;
  }

  private unpairedReason(
    phone: string | null,
    personExtId: number | null,
    wecomUserid: string | null,
    maps: MatchMaps,
  ): UnpairedReason {
    if (personExtId != null) {
      const matches = maps.byPerson.get(personExtId);
      if (matches && matches.length > 0) {
        if (matches.length > 1) return 'AMBIGUOUS_PERSON';
        return matches[0].occupied ? 'EMPLOYEE_OCCUPIED' : 'MATCH_AVAILABLE';
      }
    }
    if (wecomUserid) {
      const matches = maps.byWecom.get(wecomUserid);
      if (matches && matches.length > 0) {
        if (matches.length > 1) return 'AMBIGUOUS_WECOM_ID';
        return matches[0].occupied ? 'EMPLOYEE_OCCUPIED' : 'MATCH_AVAILABLE';
      }
    }
    if (phone) {
      const matches = maps.byPhone.get(phone);
      if (matches && matches.length > 0) {
        if (matches.length > 1) return 'AMBIGUOUS_PHONE';
        return matches[0].occupied ? 'EMPLOYEE_OCCUPIED' : 'MATCH_AVAILABLE';
      }
    }
    if (!phone && personExtId == null && !wecomUserid) return 'NO_PHONE';
    return 'NO_EMPLOYEE_MATCH';
  }
}
