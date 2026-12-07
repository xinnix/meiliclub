import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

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
      let reason: UnpairedReason = 'NO_PHONE';
      if (item.phone) {
        const matches = byPhone.get(item.phone) ?? [];
        if (matches.length === 0) reason = 'NO_EMPLOYEE_MATCH';
        else if (matches.length > 1) reason = 'AMBIGUOUS_PHONE';
        else reason = 'MATCH_AVAILABLE';
      }
      unpaired.push({
        id: item.id,
        name: item.name,
        phone: item.phone,
        storeId: item.storeId,
        reason,
      });
    }

    return {
      staffTotal: staff.length,
      pairedTotal,
      unpairedTotal: unpaired.length,
      unpaired,
    };
  }
}
