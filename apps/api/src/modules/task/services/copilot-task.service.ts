import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { UserReminderService } from '../../service-desk/services/user-reminder.service';

/** 任务触发后保留天数：超期未处理自动降级 EXPIRED，不再重复提醒（PRD F7） */
const TASK_EXPIRE_AFTER_DAYS = 30;

/** 复购跟进偏移天数默认值（mvp.md 步骤 5：首购 35 天空瓶提醒） */
const REPURCHASE_OFFSET_DAYS_DEFAULT = 35;

const DAY_MS = 24 * 60 * 60 * 1000;

/** 任务创建入参（通用入口：系统事件钩子 / admin 手建共用） */
export interface CreateCopilotTaskInput {
  contactId: string;
  taskType: 'REPURCHASE' | 'FOLLOW_UP' | 'ESCALATION';
  sourceType?: 'ORDER' | 'ADMIN_MANUAL' | 'KF_ESCALATION' | 'AGENT_TRIGGER' | null; // 与 sourceId 组成幂等键；null = 无触发源（手建可多条）
  sourceId?: string | null;
  title?: string | null;
  payload?: Record<string, unknown>;
  triggerAt?: Date;
  assigneeId?: string | null; // 显式派单覆盖（如 KF 升级转接指定顾问）；缺省回落 Contact.ownerEmployeeId
}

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
    private readonly settings: SettingsService,
    private readonly userReminder: UserReminderService,
  ) {}

  /**
   * 通用任务生成入口：解析 Contact 归属销售派单（无主 = assigneeId NULL，侧边栏全员可见兜底）。
   * 幂等：[sourceType, sourceId, taskType] 联合唯一（仅自动触发源有），重复静默跳过；
   * contact 不存在抛 NotFound（admin 手建需要 UI 反馈），其余异常向上抛。
   */
  async createTask(input: CreateCopilotTaskInput): Promise<{ id: string }> {
    const contact = await this.prisma.contact.findUnique({
      where: { id: input.contactId },
      select: { id: true, ownerEmployeeId: true },
    });
    if (!contact) throw new NotFoundException('客户档案不存在');

    try {
      const task = await this.prisma.copilotTask.create({
        data: {
          contactId: input.contactId,
          taskType: input.taskType,
          sourceType: input.sourceType ?? null,
          sourceId: input.sourceId ?? null,
          title: input.title ?? null,
          triggerAt: input.triggerAt ?? new Date(),
          // 派单：显式指定优先（升级转接指定顾问），缺省归属销售；无主留空
          assigneeId: input.assigneeId !== undefined ? input.assigneeId : contact.ownerEmployeeId,
          payload: (input.payload ?? {}) as any,
        },
      });
      this.logger.log(
        `销售任务已生成: ${input.taskType} contact=${input.contactId} assignee=${input.assigneeId ?? contact.ownerEmployeeId ?? '无主'}`,
      );
      return { id: task.id };
    } catch (err: any) {
      if (err?.code === 'P2002') {
        this.logger.log(`销售任务已存在，幂等跳过: ${input.taskType} source=${input.sourceId}`);
        const existing = await this.prisma.copilotTask.findFirst({
          where: {
            taskType: input.taskType,
            sourceType: input.sourceType ?? null,
            sourceId: input.sourceId ?? null,
          },
          select: { id: true },
        });
        return { id: existing?.id ?? '' };
      }
      throw err;
    }
  }

  /**
   * 订单履约钩子：发货完成（PAID→COMPLETED）后按偏移天数排期复购跟进任务。
   * 规则：WHEN Order_Fulfilled IF Lifecycle_Days > 0 THEN Schedule_Task(Offset_Days)。
   * 失败只记日志不抛出——任务生成不应阻断发货主流程。
   */
  async createRepurchaseForOrder(order: RepurchaseOrderInfo): Promise<void> {
    try {
      if (!order.contactId) return; // 无企微客户档案（小程序自主单）→ 无跟进对象
      const offsetDays = await this.getOffsetDays();
      if (offsetDays <= 0) return;

      await this.createTask({
        contactId: order.contactId,
        taskType: 'REPURCHASE',
        sourceType: 'ORDER',
        sourceId: order.id,
        triggerAt: new Date(Date.now() + offsetDays * DAY_MS),
        payload: {
          orderNo: order.orderNo,
          source: order.source,
          productName: order.productName ?? null,
          totalAmountFen: order.totalAmountFen,
          fulfilledAt: new Date().toISOString(),
        },
      });
      this.logger.log(`复购跟进任务已排期: 订单 ${order.orderNo} → ${offsetDays} 天后提醒`);
    } catch (err: any) {
      this.logger.error(`复购任务生成失败: 订单 ${order.orderNo}, ${err?.message}`);
    }
  }

  /**
   * 到期待跟进列表（侧边栏「待跟进」置顶数据源）。
   * 可见性：派单任务仅归属销售可见，无主任务任何销售可见（谁接待谁跟进）。
   * include 客户名/externalUserId：跨客户待办需要显示客户并支持跳转会话。
   * D1：恒过滤 surface=WECOM_SIDEBAR，员工端 STAFFAPP 任务不进企微侧栏（陷阱 1 零破坏）。
   */
  listDueForContact(contactId: string, opts?: { assigneeId?: string | null }) {
    const where: Record<string, unknown> = {
      surface: 'WECOM_SIDEBAR',
      contactId,
      status: 'PENDING',
      triggerAt: { lte: new Date() },
    };
    if (opts?.assigneeId) {
      where.OR = [{ assigneeId: null }, { assigneeId: opts.assigneeId }];
    } else {
      where.assigneeId = null; // 无法确认身份（非 Employee 白名单成员）→ 仅无主任务
    }
    return this.prisma.copilotTask.findMany({
      where,
      orderBy: { triggerAt: 'asc' },
      take: 20,
      include: { contact: { select: { nickname: true, externalUserId: true, openId: true } } },
    });
  }

  /**
   * 成员维度的全部到期任务（跨客户全局待办，侧边栏置顶区数据源）。
   * 可见性规则与 listDueForContact 一致；take 50（跨客户面比单客户面大）。
   */
  listDueForAssignee(opts?: { assigneeId?: string | null }) {
    const where: Record<string, unknown> = {
      surface: 'WECOM_SIDEBAR',
      status: 'PENDING',
      triggerAt: { lte: new Date() },
    };
    if (opts?.assigneeId) {
      where.OR = [{ assigneeId: null }, { assigneeId: opts.assigneeId }];
    } else {
      where.assigneeId = null;
    }
    return this.prisma.copilotTask.findMany({
      where,
      orderBy: { triggerAt: 'asc' },
      take: 50,
      include: { contact: { select: { nickname: true, externalUserId: true, openId: true } } },
    });
  }

  /**
   * 完成/忽略任务（仅 PENDING 可流转，updateMany 条件更新保证并发安全）。
   * handledBy = 实际处理人（企微 userid / admin:<id>），与派单归属 assigneeId 分离。
   */
  async complete(taskId: string, action: 'sent' | 'dismissed', handledBy: string) {
    const status = action === 'sent' ? 'DONE' : 'DISMISSED';
    const { count } = await this.prisma.copilotTask.updateMany({
      where: { id: taskId, status: 'PENDING' },
      data: { status, handledBy, doneAt: new Date() },
    });
    if (count === 0) throw new Error('任务不存在或已处理');

    // C 端顾问服务动态：真发送完成的任务派生（best-effort 不阻断）。
    // 对外文案=真实发送的话术（suggestText）或任务类型模板；内部任务标题（销售口径）不透出 C 端
    if (action === 'sent') {
      try {
        const task = await this.prisma.copilotTask.findUnique({
          where: { id: taskId },
          select: { taskType: true, payload: true, contact: { select: { userId: true } } },
        });
        if (task?.contact?.userId) {
          const payload = task.payload as { suggestText?: unknown } | null;
          await this.userReminder.deriveAdvisorAction({
            userId: task.contact.userId,
            taskId,
            taskType: task.taskType,
            suggestText:
              typeof payload?.suggestText === 'string' && payload.suggestText.trim()
                ? payload.suggestText
                : null,
            doneAt: new Date(),
          });
        }
      } catch (err) {
        this.logger.warn(`顾问服务动态派生失败 (${taskId}): ${(err as Error).message}`);
      }
    }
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

  /** 偏移天数：服务场景行（TASK_REPURCHASE，管理端可配，停用/0=不排期）→ 平台参数 → 默认 35 */
  private async getOffsetDays(): Promise<number> {
    try {
      const scenario = await this.prisma.serviceScenario.findUnique({
        where: { key: 'TASK_REPURCHASE' },
      });
      if (scenario && !scenario.enabled) return 0;
      if (scenario && scenario.offsetDays !== null) return scenario.offsetDays;
    } catch {
      // 场景表读取失败回落平台参数（排期不因配置查询中断）
    }
    const raw = this.settings.get('TASK_REPURCHASE_OFFSET_DAYS');
    if (raw === undefined || raw === '') return REPURCHASE_OFFSET_DAYS_DEFAULT;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.floor(n) : REPURCHASE_OFFSET_DAYS_DEFAULT;
  }
}
