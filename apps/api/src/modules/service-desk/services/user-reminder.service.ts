import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { SERVICE_SCENARIO_DEFAULTS, type ServiceScenarioKey } from '@wesale/shared';
import { Prisma, type UserServiceReminder } from '@wesale/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import {
  advisorVars,
  deliveredVars,
  repurchaseVars,
  renderScenarioCopy,
  shippedVars,
  type ScenarioTemplates,
} from './reminder-copy';
import { PreferenceQuestionsService } from './preference-questions.service';

export interface UpsertReminderInput {
  userId: string;
  type: 'LOGISTICS_SHIPPED' | 'LOGISTICS_DELIVERED' | 'REPURCHASE_WINDOW' | 'ADVISOR_ACTION';
  title: string;
  body: string;
  linkPath?: string;
  sourceType: string;
  sourceId: string;
  occurredAt: Date;
  visibleFrom?: Date;
  expiresAt?: Date | null;
  metadata?: Record<string, unknown>;
}

const DAY_MS = 24 * 3600 * 1000;
/** 复购窗口默认天数（用户未自填 cycleDays 时的兜底，与 TASK_REPURCHASE_OFFSET_DAYS 同源默认） */
const REPURCHASE_WINDOW_DAYS_DEFAULT = 35;

/** 订单侧派生入参（调用方从带 product/gift include 的订单行取） */
export interface OrderReminderFacts {
  userId: string;
  orderId: string;
  orderNo: string;
  productName?: string | null;
  productSlug?: string | null;
  /** 商品长描述：收货使用指引的提取源（商家手写，非编造） */
  description?: string | null;
  shipCompany?: string | null;
  shipNo?: string | null;
}

/**
 * 用户服务提醒（UserServiceReminder）服务：派生写入 / 可见列表 / 已读 / 过期清理。
 *
 * 设计约定：
 * - 幂等：[type, sourceId] 唯一，重放 P2002 静默吞（照搬 CopilotTask / EventService 范式）；
 * - 失败隔离：派生写入永不抛出、绝不阻断主业务（同 createRepurchaseForOrder 先例）；
 * - 文案纯模板拼接真实快照，不经 LLM、无自由文本通道（红线 7 / 不虚构）；
 * - 纯站内拉取展示，无任何推送通道（红线 N3②）。
 */
@Injectable()
export class UserReminderService {
  private readonly logger = new Logger(UserReminderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly prefQuestions: PreferenceQuestionsService,
  ) {}

  // ─── 派生入口（由 product / task 模块在业务节点调用，全部 best-effort）───────

  /** 场景配置行（key 白名单内；查询失败/未 seed 返回 null → 走代码默认，派生永不因配置缺失中断） */
  private async scenarioRow(
    key: ServiceScenarioKey,
  ): Promise<
    | (ScenarioTemplates & {
        enabled: boolean;
        offsetDays: number | null;
        windowDays: number | null;
      })
    | null
  > {
    try {
      return await this.prisma.serviceScenario.findUnique({ where: { key } });
    } catch {
      return null;
    }
  }

  /** 发货动态：场景 LOGISTICS_SHIPPED（停用不派生；文案模板/可见窗口可配） */
  async deriveShipped(facts: OrderReminderFacts) {
    try {
      const s = await this.scenarioRow('LOGISTICS_SHIPPED');
      if (s && !s.enabled) return;
      const copy = renderScenarioCopy('LOGISTICS_SHIPPED', s, shippedVars(facts));
      const windowDays =
        s?.windowDays ?? SERVICE_SCENARIO_DEFAULTS.LOGISTICS_SHIPPED.windowDays ?? 30;
      await this.upsertDerived({
        userId: facts.userId,
        type: 'LOGISTICS_SHIPPED',
        title: copy.title,
        body: copy.body,
        linkPath: `/pages/order/detail?orderNo=${facts.orderNo}`,
        sourceType: 'ORDER',
        sourceId: facts.orderId,
        occurredAt: new Date(),
        expiresAt: new Date(Date.now() + windowDays * DAY_MS),
        metadata: {
          orderNo: facts.orderNo,
          productName: facts.productName ?? undefined,
          shipCompany: facts.shipCompany ?? undefined,
          shipNo: facts.shipNo ?? undefined,
        },
      });
    } catch (err) {
      this.logger.warn(`deriveShipped failed (${facts.orderNo}): ${(err as Error).message}`);
    }
  }

  /**
   * 确认收货动态 + 复购窗口提醒（两条 COMPLETED 路径共用，一次写入两条）。
   * 周期优先级：用户自填 cycleDays → 平台参数 SERVICE_REPURCHASE_WINDOW_DAYS（0 关闭）→ 默认 35。
   */
  async deriveCompleted(facts: OrderReminderFacts, confirmedAt: Date) {
    try {
      const s = await this.scenarioRow('LOGISTICS_DELIVERED');
      // 场景独立启停：DELIVERED 停用只跳过收货提醒，复购窗口（独立场景）照常排期
      if (!s || s.enabled) {
        const copy = renderScenarioCopy('LOGISTICS_DELIVERED', s, deliveredVars(facts));
        const windowDays =
          s?.windowDays ?? SERVICE_SCENARIO_DEFAULTS.LOGISTICS_DELIVERED.windowDays ?? 30;
        await this.upsertDerived({
          userId: facts.userId,
          type: 'LOGISTICS_DELIVERED',
          title: copy.title,
          body: copy.body,
          linkPath: facts.productSlug
            ? `/pages/product/detail?slug=${facts.productSlug}`
            : `/pages/order/detail?orderNo=${facts.orderNo}`,
          sourceType: 'ORDER',
          sourceId: facts.orderId,
          occurredAt: confirmedAt,
          expiresAt: new Date(confirmedAt.getTime() + windowDays * DAY_MS),
          metadata: { orderNo: facts.orderNo, productName: facts.productName ?? undefined },
        });
      }
    } catch (err) {
      this.logger.warn(
        `deriveCompleted(delivered) failed (${facts.orderNo}): ${(err as Error).message}`,
      );
    }
    await this.deriveRepurchaseWindow(facts, confirmedAt);
  }

  /** 顾问服务动态：场景 ADVISOR_ACTION（任务完成且真发送后派生，长期留档）。
   * 对外文案只认真实话术/类型模板，内部任务标题不透出 */
  async deriveAdvisorAction(input: {
    userId: string;
    taskId: string;
    taskType?: string | null;
    suggestText?: string | null;
    doneAt: Date;
  }) {
    try {
      const s = await this.scenarioRow('ADVISOR_ACTION');
      if (s && !s.enabled) return;
      const copy = renderScenarioCopy(
        'ADVISOR_ACTION',
        s,
        advisorVars(input.suggestText, input.taskType),
      );
      await this.upsertDerived({
        userId: input.userId,
        type: 'ADVISOR_ACTION',
        title: copy.title,
        body: copy.body,
        sourceType: 'COPILOT_TASK',
        sourceId: input.taskId,
        occurredAt: input.doneAt,
        expiresAt: null, // 长期留档
      });
    } catch (err) {
      this.logger.warn(`deriveAdvisorAction failed (${input.taskId}): ${(err as Error).message}`);
    }
  }

  /** 复购窗口：场景 REPURCHASE_WINDOW（停用不派生；offsetDays=提前浮现天数，默认 7）。
   * visibleFrom = 确认收货 + max(cycleDays − 提前量, 1) 天到点浮现；过期 = 浮现后 windowDays 天 */
  private async deriveRepurchaseWindow(facts: OrderReminderFacts, confirmedAt: Date) {
    try {
      const s = await this.scenarioRow('REPURCHASE_WINDOW');
      if (s && !s.enabled) return;
      const cycleDays = await this.resolveCycleDays(facts.userId);
      if (cycleDays == null) return; // 平台参数填 0 = 关闭该类提醒
      const leadDays = s?.offsetDays ?? SERVICE_SCENARIO_DEFAULTS.REPURCHASE_WINDOW.offsetDays ?? 7;
      const windowDays =
        s?.windowDays ?? SERVICE_SCENARIO_DEFAULTS.REPURCHASE_WINDOW.windowDays ?? 30;
      const visibleFrom = new Date(
        confirmedAt.getTime() + Math.max(cycleDays - leadDays, 1) * DAY_MS,
      );
      const copy = renderScenarioCopy('REPURCHASE_WINDOW', s, repurchaseVars(facts));
      await this.upsertDerived({
        userId: facts.userId,
        type: 'REPURCHASE_WINDOW',
        title: copy.title,
        body: copy.body,
        linkPath: facts.productSlug
          ? `/pages/product/detail?slug=${facts.productSlug}`
          : `/pages/mall/index`,
        sourceType: 'ORDER',
        sourceId: facts.orderId,
        occurredAt: confirmedAt,
        visibleFrom,
        expiresAt: new Date(visibleFrom.getTime() + windowDays * DAY_MS),
        metadata: { orderNo: facts.orderNo, productName: facts.productName ?? undefined },
      });
    } catch (err) {
      this.logger.warn(
        `deriveRepurchaseWindow failed (${facts.orderNo}): ${(err as Error).message}`,
      );
    }
  }

  /**
   * 周期解析：cycleDays 题在启用集时用户自填优先（题被禁用则跳过自填值，不采信旧答案）；
   * 否则平台参数 SERVICE_REPURCHASE_WINDOW_DAYS（0=关闭）；读写失败返回默认。
   * public：复购窗口派生与首页问候语（greeting.ts）共用同一解析，口径必须一致。
   */
  async resolveCycleDays(userId: string): Promise<number | null> {
    const cycleQuestionEnabled = this.prefQuestions
      .getEnabledQuestions()
      .some((q) => q.key === 'cycleDays');
    if (cycleQuestionEnabled) {
      try {
        const profile = await this.prisma.userServiceProfile.findUnique({
          where: { userId },
          select: { preferences: true },
        });
        const prefs = profile?.preferences as { cycleDays?: unknown } | null;
        if (prefs && typeof prefs.cycleDays === 'number' && prefs.cycleDays > 0) {
          return Math.floor(prefs.cycleDays);
        }
      } catch {
        // 档案读取失败走平台参数兜底
      }
    }
    const raw = this.settings.get('SERVICE_REPURCHASE_WINDOW_DAYS');
    if (raw === undefined || raw === '') return REPURCHASE_WINDOW_DAYS_DEFAULT;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null; // 填 0/非法 = 关闭
    return Math.floor(n);
  }

  // ─── 基础派生写入 / 查询 ──────────────────────────────────────

  /** 派生写入（幂等，best-effort）：成功返回提醒行，重复/失败返回 null */
  async upsertDerived(input: UpsertReminderInput) {
    try {
      return await this.prisma.userServiceReminder.create({
        data: {
          userId: input.userId,
          type: input.type,
          title: input.title,
          body: input.body,
          linkPath: input.linkPath,
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          occurredAt: input.occurredAt,
          visibleFrom: input.visibleFrom ?? new Date(),
          expiresAt: input.expiresAt ?? null,
          metadata: input.metadata ? (input.metadata as Prisma.InputJsonValue) : Prisma.JsonNull,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return null; // 重放/重试，首个写入者胜出
      }
      this.logger.warn(
        `Reminder derive failed (type=${input.type} source=${input.sourceType}:${input.sourceId}): ${(err as Error).message}`,
      );
      return null;
    }
  }

  /** 时间窗内的可见提醒（倒序），C 端列表/首页卡共用 */
  async listVisible(userId: string, opts: { page?: number; limit?: number; take?: number }) {
    const where = this.visibleWhere(userId);
    const take = opts.take ?? Math.min(opts.limit ?? 20, 50);
    const page = opts.page ?? 1;
    const [rows, total] = await Promise.all([
      this.prisma.userServiceReminder.findMany({
        where,
        orderBy: { occurredAt: 'desc' },
        skip: opts.take ? undefined : (page - 1) * take,
        take,
      }),
      opts.take ? this.prisma.userServiceReminder.count({ where }) : Promise.resolve(0),
    ]);
    return { rows, total };
  }

  /** 红点数 = 时间窗内未读数 */
  async countUnread(userId: string): Promise<number> {
    return this.prisma.userServiceReminder.count({ where: this.visibleWhere(userId, true) });
  }

  /** 最近一条可见收货提醒（首页问候语的服务周期信号源；无则 null） */
  async latestDelivered(userId: string): Promise<UserServiceReminder | null> {
    return this.prisma.userServiceReminder.findFirst({
      where: { ...this.visibleWhere(userId), type: 'LOGISTICS_DELIVERED' },
      orderBy: { occurredAt: 'desc' },
    });
  }

  /** 标记已读：ids 数组或 all */
  async markRead(userId: string, input: { ids?: string[]; all?: boolean }) {
    const where = input.all
      ? { userId, readAt: null }
      : { userId, readAt: null, id: { in: input.ids ?? [] } };
    const res = await this.prisma.userServiceReminder.updateMany({
      where,
      data: { readAt: new Date() },
    });
    return { updated: res.count };
  }

  /** 过期清理：expiresAt 已过 30 天宽限的行硬删（时间线兜底读订单/流水表，不依赖提醒行） */
  @Cron(CronExpression.EVERY_DAY_AT_5AM)
  async purgeExpired() {
    const threshold = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    try {
      const res = await this.prisma.userServiceReminder.deleteMany({
        where: { expiresAt: { not: null, lt: threshold } },
      });
      if (res.count > 0) this.logger.log(` purged ${res.count} expired reminders`);
    } catch (err) {
      this.logger.warn(`purgeExpired failed: ${(err as Error).message}`);
    }
  }

  /** 可见性条件：visibleFrom 已到 + 未过期；unread=true 追加未读 */
  private visibleWhere(userId: string, unread = false) {
    const now = new Date();
    return {
      userId,
      visibleFrom: { lte: now },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      ...(unread ? { readAt: null } : {}),
    };
  }
}
