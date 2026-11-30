import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { ItemcodeClaimService } from '../services/itemcode-claim.service';

/**
 * 核销补发定时任务（itemcode-mall-plan §7.4 第 5 条）：
 * 核销结果未知（传输断链）的 PENDING 流水，按 claimRequestId 查 code.claim.get
 * 补确认、补入账；查无此请求的（请求未达中台）同键重发。用户侧看到「稍后到账」。
 * 未启用（ITEMCODE_ENABLED）时补发服务内部直接返回，不报错轰炸。
 */
@Injectable()
export class ItemcodeClaimRetrySchedule {
  private readonly logger = new Logger(ItemcodeClaimRetrySchedule.name);
  /** 防上一轮未跑完时重入 */
  private running = false;

  constructor(private readonly claim: ItemcodeClaimService) {}

  /** 每分钟一次（幂等安全，重叠由 running 标志挡住） */
  @Interval(60_000)
  async reconcile(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.claim.reconcilePending();
    } catch (e: unknown) {
      this.logger.warn(`补发任务异常：${e instanceof Error ? e.message : e}`);
    } finally {
      this.running = false;
    }
  }
}
