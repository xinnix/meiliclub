import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DICT_TYPES } from '@meiliclub/shared';
import { ItemcodeDictSyncService } from '../services/itemcode-dict-sync.service';

/**
 * 一物一码字典同步定时任务（口径：itemcode-mall-plan §7.2）：
 *   - 每小时增量（游标断点续传）
 *   - 每晚一次全量校对（补漏、刷新名称、源端已删行置失效）
 * 未启用（ITEMCODE_ENABLED）或配置缺失时同步服务内部直接跳过，不报错轰炸。
 */
@Injectable()
export class ItemcodeDictSyncSchedule {
  private readonly logger = new Logger(ItemcodeDictSyncSchedule.name);

  constructor(private readonly sync: ItemcodeDictSyncService) {}

  /** 每小时第 7 分（避开整点高峰） */
  @Cron('0 7 * * * *', { name: 'itemcode-dict-incremental' })
  async hourlyIncremental(): Promise<void> {
    for (const dictType of DICT_TYPES) {
      await this.sync.syncIncremental(dictType).catch((e: unknown) => {
        // 单类失败不影响其余字典；错误已记入游标行，下轮自然重试
        this.logger.debug(`增量同步 ${dictType} 未完成：${e instanceof Error ? e.message : e}`);
      });
    }
  }

  /** 每晚 02:30 全量校对 */
  @Cron('0 30 2 * * *', { name: 'itemcode-dict-full-check' })
  async nightlyFullCheck(): Promise<void> {
    for (const dictType of DICT_TYPES) {
      await this.sync.syncFullCheck(dictType).catch((e: unknown) => {
        this.logger.debug(`全量校对 ${dictType} 未完成：${e instanceof Error ? e.message : e}`);
      });
    }
  }
}
