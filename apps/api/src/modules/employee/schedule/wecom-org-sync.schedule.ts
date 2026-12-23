import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { SettingsService } from '../../settings/settings.service';
import { EmployeeService } from '../services/employee.service';

/**
 * 企微组织同步定时任务：
 *   - 每日 03:10 同步部门树 + 成员（避开 02:30 一物一码全量校对高峰）
 * 企微凭据或品牌总部部门 ID（WX_WORK_STAFF_DEPARTMENT_ID，组织同步根部门）未配置时静默跳过（对齐 itemcode-dict-sync 口径，不报错轰炸）；
 * 手动按钮（员工管理页「从企微同步」）走同一入口，可随时补跑。
 */
@Injectable()
export class WecomOrgSyncSchedule {
  private readonly logger = new Logger(WecomOrgSyncSchedule.name);

  constructor(
    private readonly employeeService: EmployeeService,
    private readonly settings: SettingsService,
  ) {}

  @Cron('0 10 3 * * *', { name: 'wecom-org-sync' })
  async dailySync(): Promise<void> {
    const corpId = this.settings.get('WX_WORK_CORP_ID');
    const secret = this.settings.get('WX_WORK_SECRET');
    const departmentId = this.settings.get('WX_WORK_STAFF_DEPARTMENT_ID');
    if (!corpId || !secret || !departmentId) {
      this.logger.debug('企微凭据或品牌总部部门 ID 未配置，跳过组织同步');
      return;
    }
    await this.employeeService.syncFromWecom().catch((e: unknown) => {
      // 失败不影响服务运行；下轮定时或手动按钮自然重试
      this.logger.warn(`企微组织同步未完成：${e instanceof Error ? e.message : e}`);
    });
  }
}
