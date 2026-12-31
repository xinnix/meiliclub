import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PersonMasterSyncService } from '../services/person-master-sync.service';

/**
 * 人员主档增量对账定时任务（组织人员主数据收口 P0）：
 * 每天 03:25 拉取 mono person_map 增量，只补空不覆盖，冲突进人工清单。
 * 未启用/缺配置/mono 接口未上线时服务内部安全跳过并记日志。
 */
@Injectable()
export class PersonMasterReconcileSchedule {
  private readonly logger = new Logger(PersonMasterReconcileSchedule.name);

  constructor(private readonly sync: PersonMasterSyncService) {}

  /** 每天 03:25（避开字典全量校对 02:30 与企微员工同步 03:10） */
  @Cron('0 25 3 * * *', { name: 'person-master-reconcile' })
  async dailyReconcile(): Promise<void> {
    await this.sync.reconcileFromApi().catch((e: unknown) => {
      this.logger.warn(`人员主档对账异常：${e instanceof Error ? e.message : e}`);
    });
  }
}
