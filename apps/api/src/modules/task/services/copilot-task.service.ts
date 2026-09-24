import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../../prisma/prisma.service';

/** 任务触发后保留天数：超期未处理自动降级 EXPIRED，不再重复提醒（PRD F7） */
const TASK_EXPIRE_AFTER_DAYS = 30;

/** 复购跟进偏移天数默认值（mvp.md 步骤 5：首购 35 天空瓶提醒） */
const REPURCHASE_OFFSET_DAYS_DEFAULT = 35;

const DAY_MS = 24 * 60 * 60 * 1000;

/** 发货钩子的最小订单信息（OrderService 组装，productName 需 include） */
export interface RepurchaseOrderInfo {
  id: string;
  contactId?: string | null;
  orderNo: string;
  source: string;
  totalAmountFen: number;
  productName?: string | null;
}

@Injectable()
export class CopilotTaskService {
  private readonly logger = new Logger(CopilotTaskService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * 订单履约钩子：发货完成（PAID→COMPLETED）后按偏移天数排期复购跟进任务。
   * 规则：WHEN Order_Fulfilled IF Lifecycle_Days > 0 THEN Schedule_Task(Offset_Days)。
   * 幂等：[sourceOrderId, taskType] 联合唯一，重复调用静默跳过；
   * 失败只记日志不抛出——任务生成不应阻断发货主流程。
   */
  async createRepurchaseForOrder(order: RepurchaseOrderInfo): Promise<void> {
    try {
      if (!order.contactId) return; // 无企微客户档案（小程序自主单）→ 无跟进对象
      const offsetDays = this.getOffsetDays();
      if (offsetDays <= 0) return;

      await this.prisma.copilotTask.create({
        data: {
          contactId: order.contactId,
          taskType: 'REPURCHASE',
          sourceOrderId: order.id,
          triggerAt: new Date(Date.now() + offsetDays * DAY_MS),
          payload: {
            orderNo: order.orderNo,
            source: order.source,
            productName: order.productName ?? null,
            totalAmountFen: order.totalAmountFen,
            fulfilledAt: new Date().toISOString(),
          },
        },
      });
      this.logger.log(`复购跟进任务已排期: 订单 ${order.orderNo} → ${offsetDays} 天后提醒`);
    } catch (err: any) {
      if (err?.code === 'P2002') return; // 已生成过，幂等跳过
      this.logger.error(`复购任务生成失败: 订单 ${order.orderNo}, ${err?.message}`);
    }
  }

  /** 到期待跟进列表（侧边栏「待跟进」置顶数据源） */
  listDueForContact(contactId: string) {
    return this.prisma.copilotTask.findMany({
      where: { contactId, status: 'PENDING', triggerAt: { lte: new Date() } },
      orderBy: { triggerAt: 'asc' },
      take: 20,
    });
  }

  /**
   * 完成/忽略任务（仅 PENDING 可流转，updateMany 条件更新保证并发安全）
   */
  async complete(taskId: string, action: 'sent' | 'dismissed', assigneeId: string) {
    const status = action === 'sent' ? 'DONE' : 'DISMISSED';
    const { count } = await this.prisma.copilotTask.updateMany({
      where: { id: taskId, status: 'PENDING' },
      data: { status, assigneeId, doneAt: new Date() },
    });
    if (count === 0) throw new Error('任务不存在或已处理');
    return { status };
  }

  /** 每小时扫描：触发后 30 天仍未处理的任务降级 EXPIRED（到期不重复触发） */
  @Cron(CronExpression.EVERY_HOUR)
  async expireStaleTasks() {
    const cutoff = new Date(Date.now() - TASK_EXPIRE_AFTER_DAYS * DAY_MS);
    const { count } = await this.prisma.copilotTask.updateMany({
      where: { status: 'PENDING', triggerAt: { lt: cutoff } },
      data: { status: 'EXPIRED' },
    });
    if (count > 0) this.logger.log(`过期跟进任务降级 ${count} 条`);
  }

  /** 偏移天数：DB/平台参数优先（SettingsAwareConfigService），留空用默认 35 */
  private getOffsetDays(): number {
    const raw = this.configService.get<string>('TASK_REPURCHASE_OFFSET_DAYS');
    if (raw === undefined || raw === '') return REPURCHASE_OFFSET_DAYS_DEFAULT;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.floor(n) : REPURCHASE_OFFSET_DAYS_DEFAULT;
  }
}
