import { Injectable, Logger } from '@nestjs/common';
import { BaseService } from '../../../common/base.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { ContactWayService } from '../../wecom/services/contact-way.service';

/**
 * 企业员工（销售顾问）
 * 小程序列表：启用员工 + 活码二维码 lazy 生成（生成一次落库缓存）
 */
@Injectable()
export class EmployeeService extends BaseService<'Employee'> {
  private readonly logger = new Logger(EmployeeService.name);
  /** 进行中的活码生成 Promise（单实例并发去重） */
  private qrPending = new Map<string, Promise<string | null>>();

  constructor(
    prisma: PrismaService,
    private readonly contactWayService: ContactWayService,
  ) {
    super(prisma, 'Employee');
  }

  /** 小程序「销售顾问」列表：公开字段 + 缺失二维码的并行补齐（失败降级为无码） */
  async listForMiniapp() {
    const employees = await this.model.findMany({
      where: { isActive: true },
      orderBy: [{ sort: 'asc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        name: true,
        title: true,
        bio: true,
        avatar: true,
        qrUrl: true,
      },
    });

    const ensured = await Promise.all(
      employees.map(async (emp) => {
        if (emp.qrUrl) return emp;
        const qrUrl = await this.ensureQr(emp.id);
        return qrUrl ? { ...emp, qrUrl } : emp;
      }),
    );
    return ensured;
  }

  /** 首次查询时生成活码并落库；失败返回 null（不阻塞列表），下次查询自动重试 */
  private async ensureQr(employeeId: string): Promise<string | null> {
    const pending = this.qrPending.get(employeeId);
    if (pending) return pending;

    const promise = (async () => {
      try {
        const emp = await this.model.findUnique({
          where: { id: employeeId },
          select: { wecomUserid: true },
        });
        if (!emp?.wecomUserid) return null;

        const { qrUrl } = await this.contactWayService.resolveForMember(emp.wecomUserid, {
          statePrefix: 'emp_',
          remark: '小程序销售顾问页（自动创建）',
        });
        await this.model.update({
          where: { id: employeeId },
          data: { qrUrl },
        });
        return qrUrl;
      } catch (err: any) {
        this.logger.warn(
          `员工活码生成失败 employeeId=${employeeId}: ${err.message}（列表降级为无二维码）`,
        );
        return null;
      } finally {
        this.qrPending.delete(employeeId);
      }
    })();
    this.qrPending.set(employeeId, promise);
    return promise;
  }
}
