import { Injectable, Logger } from '@nestjs/common';
import { BaseService } from '../../../common/base.service';
import { BusinessException } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { ContactWayService } from '../../wecom/services/contact-way.service';
import { WecomApiService } from '../../wecom/services/wecom-api.service';

export interface PhoneSyncResult {
  /** 参与同步的在册员工数 */
  total: number;
  /** 手机号新写入/变更数 */
  updated: number;
  /** 手机号未变化数 */
  unchanged: number;
  /** 企微未返回手机号数（多为通讯录手机号读取权限未开） */
  missingPhone: number;
  /** 单个成员拉取失败（不中断整轮；报表可见，不静默堆积） */
  failed: Array<{ employeeId: string; wecomUserid: string; reason: string }>;
}

/**
 * 企业员工（销售顾问）
 * 小程序列表：启用员工 + 活码二维码 lazy 生成（生成一次落库缓存）
 * 管理端：从企微通讯录按部门一键同步成员
 */
@Injectable()
export class EmployeeService extends BaseService<'employee'> {
  private readonly logger = new Logger(EmployeeService.name);
  /** 进行中的活码生成 Promise（单实例并发去重） */
  private qrPending = new Map<string, Promise<string | null>>();
  /** 活码生成最近失败时间（退避：5 分钟内不再打企微 API） */
  private qrFailedAt = new Map<string, number>();
  private static readonly QR_RETRY_INTERVAL_MS = 5 * 60 * 1000;

  constructor(
    prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly contactWayService: ContactWayService,
    private readonly wecomApiService: WecomApiService,
  ) {
    super(prisma, 'employee');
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

  /**
   * 从企微通讯录按品牌总部部门一键同步组织与成员（upsert by wecomUserid）。
   * 根部门取平台参数「品牌总部部门 ID」，department/list 返回该部门及全部下级子树。
   * 先拉部门树缓存到 WecomDepartment（只 upsert 不删除，storeId 映射保留），
   * 再拉成员：同步字段姓名/头像/职务/部门归属（候选∩同步范围取树深最深者）；
   * bio/sort/isActive 保留本地值。部门缺失靠 syncedAt 滞后暴露，不做物理删除。
   */
  async syncFromWecom(
    adminId?: string,
  ): Promise<{ created: number; updated: number; deptCount: number }> {
    const departmentId = Number(this.settings.get('WX_WORK_STAFF_DEPARTMENT_ID') ?? '');
    if (!departmentId) {
      throw new BusinessException({
        message: '未配置品牌总部部门 ID，请先在「系统设置 → 平台参数 → 企业微信」填写',
        errorCode: 'EMPLOYEE_SYNC_DEPARTMENT_MISSING',
      });
    }

    const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
    const secret = this.settings.get('WX_WORK_SECRET') ?? '';
    const accessToken = await this.wecomApiService.getAccessToken(corpId, secret);

    // 1. 同步部门树缓存（department/list 返回该部门及全部子部门的平铺数组）
    const deptList = await this.wecomApiService.listDepartments(accessToken, departmentId);
    const departments: { id: number; name?: string; parentid?: number; order?: number }[] =
      deptList.department ?? [];
    const syncedAt = new Date();
    for (const dept of departments) {
      await this.prisma.wecomDepartment.upsert({
        where: { deptId: dept.id },
        create: {
          deptId: dept.id,
          name: dept.name ?? String(dept.id),
          parentId: dept.parentid ?? null,
          order: dept.order ?? 0,
          syncedAt,
        },
        // storeId 是人工映射，同步不触碰；缺失部门不删除（syncedAt 滞后暴露）
        update: {
          name: dept.name ?? String(dept.id),
          parentId: dept.parentid ?? null,
          order: dept.order ?? 0,
          syncedAt,
        },
      });
    }
    if (departments.length === 0) {
      this.logger.warn(`企微部门列表为空（品牌总部=${departmentId}），检查应用可见范围`);
    }

    // 树深表：parentId 可能指向同步范围外的上级，按深度 0 处理
    const byId = new Map(departments.map((d) => [d.id, d]));
    const depthById = new Map<number, number>();
    const depthOf = (id: number): number => {
      const cached = depthById.get(id);
      if (cached !== undefined) return cached;
      const dept = byId.get(id);
      const depth = dept?.parentid && byId.has(dept.parentid) ? depthOf(dept.parentid) + 1 : 0;
      depthById.set(id, depth);
      return depth;
    };

    // 2. 拉成员（fetch_child 全量子树）
    const list = await this.wecomApiService.listDepartmentSimpleUsers(accessToken, departmentId);
    const users: { userid: string; name?: string }[] = list.userlist ?? [];
    if (users.length === 0) {
      return { created: 0, updated: 0, deptCount: departments.length };
    }

    let created = 0;
    let updated = 0;
    // 逐个取详情（avatar/position/department）：同步是低频管理操作，可接受串行调用
    for (const user of users) {
      let avatar: string | undefined;
      let title: string | undefined;
      let wecomDeptId: number | null = null;
      try {
        const detail = await this.wecomApiService.getMember(accessToken, user.userid);
        avatar = detail.avatar || undefined;
        title = detail.position || undefined;
        // 部门归属：成员所属部门 ∩ 本次同步到的部门，取树深最深者（并列取企微排序值小者）
        const candidates: number[] = Array.isArray(detail.department) ? detail.department : [];
        const inSync = candidates.filter((id: number) => byId.has(id));
        if (inSync.length > 0) {
          inSync.sort((a: number, b: number) => {
            const depthDiff = depthOf(b) - depthOf(a);
            if (depthDiff !== 0) return depthDiff;
            return (byId.get(a)?.order ?? 0) - (byId.get(b)?.order ?? 0);
          });
          wecomDeptId = inSync[0];
        }
      } catch (err: any) {
        this.logger.warn(`拉取成员详情失败 userid=${user.userid}: ${err.message}`);
      }

      const existing = await this.model.findUnique({ where: { wecomUserid: user.userid } });
      if (existing) {
        await this.model.update({
          where: { wecomUserid: user.userid },
          data: {
            name: user.name || existing.name,
            avatar: avatar ?? existing.avatar,
            title: title ?? existing.title,
            // 详情拉取失败（undefined）时保留旧值；部门调动会在下轮同步覆盖
            wecomDeptId: wecomDeptId ?? existing.wecomDeptId,
            updatedById: adminId,
          },
        });
        updated++;
      } else {
        await this.model.create({
          data: {
            name: user.name || user.userid,
            wecomUserid: user.userid,
            avatar,
            title,
            wecomDeptId,
            isActive: true,
            createdById: adminId,
            updatedById: adminId,
          },
        });
        created++;
      }
    }

    this.logger.log(
      `企微组织同步完成: 品牌总部=${departmentId}, 部门数=${departments.length}, 新建=${created}, 更新=${updated}`,
    );
    return { created, updated, deptCount: departments.length };
  }

  /**
   * 从企微通讯录同步员工手机号（A-P3 美容师配对钥匙）。
   * 逐个 user/get 读 mobile（需通讯录手机号读取权限）；单个失败只记入报表不中断整轮。
   * 手机号缺失 = 权限未开或成员未填，交由 admin 手工指认（C4），不在此猜测。
   */
  async syncPhonesFromWecom(): Promise<PhoneSyncResult> {
    const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
    const secret = this.settings.get('WX_WORK_SECRET') ?? '';
    if (!corpId || !secret) {
      throw new BusinessException({
        message: '未配置企微通讯录凭据，请先在「系统设置 → 平台参数 → 企业微信」填写',
        errorCode: 'EMPLOYEE_SYNC_WECOM_UNCONFIGURED',
      });
    }

    const accessToken = await this.wecomApiService.getAccessToken(corpId, secret);
    const employees = await this.model.findMany({
      where: { isActive: true },
      select: { id: true, wecomUserid: true, phone: true },
    });

    const result: PhoneSyncResult = {
      total: employees.length,
      updated: 0,
      unchanged: 0,
      missingPhone: 0,
      failed: [],
    };

    for (const employee of employees) {
      try {
        const detail = await this.wecomApiService.getMember(accessToken, employee.wecomUserid);
        const mobile =
          typeof detail?.mobile === 'string' && detail.mobile.trim() ? detail.mobile.trim() : null;
        if (!mobile) {
          result.missingPhone++;
          this.logger.warn(
            `手机号缺失（通讯录读取权限未开或成员未填）: employee=${employee.id} userid=${employee.wecomUserid}`,
          );
          continue;
        }
        if (mobile === employee.phone) {
          result.unchanged++;
          continue;
        }
        await this.model.update({ where: { id: employee.id }, data: { phone: mobile } });
        result.updated++;
      } catch (err: any) {
        result.failed.push({
          employeeId: employee.id,
          wecomUserid: employee.wecomUserid,
          reason: err?.message ?? String(err),
        });
        this.logger.warn(
          `手机号同步失败: employee=${employee.id} userid=${employee.wecomUserid} ${err?.message}`,
        );
      }
    }

    this.logger.log(
      `企微手机号同步完成: 共 ${result.total}, 更新 ${result.updated}, 无变化 ${result.unchanged}, 缺失 ${result.missingPhone}, 失败 ${result.failed.length}`,
    );
    return result;
  }

  /** 首次查询时生成活码并落库；失败返回 null（不阻塞列表），按退避间隔自动重试 */
  private async ensureQr(employeeId: string): Promise<string | null> {
    const failedAt = this.qrFailedAt.get(employeeId);
    if (failedAt && Date.now() - failedAt < EmployeeService.QR_RETRY_INTERVAL_MS) {
      return null;
    }

    const pending = this.qrPending.get(employeeId);
    if (pending) return pending;

    const promise = (async () => {
      try {
        const emp = await this.model.findUnique({
          where: { id: employeeId },
          select: { wecomUserid: true },
        });
        if (!emp?.wecomUserid) return null;

        // scene=2 二维码型：顾问页长按识别添加的兜底通道（scene=1 是插件 plugid，不含二维码）
        const { qrUrl } = await this.contactWayService.resolveForMember(emp.wecomUserid, {
          statePrefix: 'emp_',
          remark: '小程序销售顾问页（自动创建）',
          scene: 2,
        });
        if (qrUrl) {
          await this.model.update({
            where: { id: employeeId },
            data: { qrUrl },
          });
        }
        this.qrFailedAt.delete(employeeId);
        return qrUrl;
      } catch (err: any) {
        this.qrFailedAt.set(employeeId, Date.now());
        this.logger.warn(
          `员工活码生成失败 employeeId=${employeeId}: ${err.message}（列表降级为无二维码，5 分钟后重试）`,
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
