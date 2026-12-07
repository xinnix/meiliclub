import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../shared/services/redis.service';
import { StaffAiTextService } from './staff-ai-text.service';
import { StaffTaskScopeService } from './staff-task-scope.service';
import type { StaffIdentity } from '../staff.tokens';

export interface StaffTodayTask {
  id: string;
  title: string | null;
  taskType: string;
  status: string;
  priority: number;
  triggerAt: string;
  subjectType: string;
  subjectRef: string | null;
  actionKey: string | null;
  outcome: string | null;
}

export interface StaffTodayView {
  /** YYYY-MM-DD（UTC+8 口径，与全仓日桶一致） */
  date: string;
  /** 早报正文（模型故障退模板文案） */
  briefing: string;
  degraded: boolean;
  todos: StaffTodayTask[];
  glance: {
    pendingCount: number;
    doneTodayCount: number;
    overdueCount: number;
    urgentCount: number;
  };
  cached: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const CST_OFFSET_MS = 8 * 60 * 60 * 1000;

/** UTC+8 日期键（与 overview/insight 的日桶同款口径） */
export function staffDayKey(now: Date = new Date()): string {
  return new Date(now.getTime() + CST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 当日结束（UTC+8 次日起点） */
function endOfDay(now: Date = new Date()): Date {
  const shifted = new Date(now.getTime() + CST_OFFSET_MS);
  const midnightShifted = Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate() + 1,
  );
  return new Date(midnightShifted - CST_OFFSET_MS);
}

function startOfDay(now: Date = new Date()): Date {
  return new Date(endOfDay(now).getTime() - DAY_MS);
}

/**
 * 员工端「今天」（拆分方案 §4.8 / D1 item 4）：
 * - 当天首开生成早报（staff_today 场景），结果当日缓存（Redis + 进程内兜底）；
 * - 模型不可用/未启用/异常 → 退模板「今天有 N 件待办，最紧要的是 X」；
 * - 今日待办 = 按范围过滤的 PENDING 任务（triggerAt <= 当日结束），优先级降序；
 * - 数据速览先本地数据（pending/doneToday/overdue/urgent），D3 后再加 mono 只读查询。
 */
@Injectable()
export class StaffTodayService {
  /** Redis 不可用时的进程内当天缓存（key = accountId:date，随日期自然淘汰） */
  private readonly memoryCache = new Map<string, StaffTodayView>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: StaffTaskScopeService,
    private readonly ai: StaffAiTextService,
    private readonly redis: RedisService,
  ) {}

  async getToday(staff: StaffIdentity, now: Date = new Date()): Promise<StaffTodayView> {
    const date = staffDayKey(now);
    const cacheKey = `staff:today:${staff.accountId}:${date}`;
    const cached = await this.readCache(cacheKey);
    if (cached) return { ...cached, cached: true };

    const [tasks, pendingCount, doneTodayCount, overdueCount, urgentCount] = await Promise.all([
      this.prisma.copilotTask.findMany({
        where: this.scope.with(staff, { status: 'PENDING', triggerAt: { lte: endOfDay(now) } }),
        orderBy: [{ priority: 'desc' }, { triggerAt: 'asc' }],
        take: 20,
        select: {
          id: true,
          title: true,
          taskType: true,
          status: true,
          priority: true,
          triggerAt: true,
          subjectType: true,
          subjectRef: true,
          actionKey: true,
          outcome: true,
        },
      }),
      this.prisma.copilotTask.count({ where: this.scope.with(staff, { status: 'PENDING' }) }),
      this.prisma.copilotTask.count({
        where: this.scope.with(staff, { status: 'DONE', doneAt: { gte: startOfDay(now) } }),
      }),
      this.prisma.copilotTask.count({
        where: this.scope.with(staff, { status: 'PENDING', triggerAt: { lt: startOfDay(now) } }),
      }),
      this.prisma.copilotTask.count({
        where: this.scope.with(staff, { status: 'PENDING', priority: { gte: 20 } }),
      }),
    ]);
    const todos: StaffTodayTask[] = tasks.map((t) => ({
      id: t.id,
      title: t.title,
      taskType: t.taskType,
      status: t.status,
      priority: t.priority,
      triggerAt: t.triggerAt.toISOString(),
      subjectType: t.subjectType,
      subjectRef: t.subjectRef,
      actionKey: t.actionKey,
      outcome: t.outcome,
    }));
    const glance = { pendingCount, doneTodayCount, overdueCount, urgentCount };

    const top = todos[0]?.title ?? '暂无待办';
    const fallbackText = `今天有 ${todos.length} 件待办，最紧要的是「${top}」，先把这件做完。`;
    const built = await this.ai.generate({
      sceneKey: 'staff_today',
      staff,
      systemPrompt:
        '你是门店店长的工作助手。根据下面的今日待办与速览，写一段 100 字以内的中文早报：' +
        '先说今天先做哪三件、为什么，再提醒逾期事项。不要编造数据，只依据提供的清单，语气简洁可执行。',
      userContent: JSON.stringify({
        date,
        todos: todos.map((t) => ({ title: t.title, type: t.taskType, priority: t.priority })),
        glance,
      }),
      fallbackText,
    });

    const view: StaffTodayView = {
      date,
      briefing: built.text,
      degraded: built.degraded,
      todos,
      glance,
      cached: false,
    };
    await this.writeCache(cacheKey, view, Math.max(1000, endOfDay(now).getTime() - now.getTime()));
    return view;
  }

  private async readCache(key: string): Promise<StaffTodayView | null> {
    if (this.redis.isAvailable()) {
      const hit = await this.redis.get<StaffTodayView>(key).catch(() => null);
      if (hit) return hit;
    }
    return this.memoryCache.get(key) ?? null;
  }

  private async writeCache(key: string, view: StaffTodayView, ttlMs: number): Promise<void> {
    this.memoryCache.set(key, view);
    if (this.redis.isAvailable()) {
      await this.redis.set(key, view, ttlMs).catch(() => undefined);
    }
  }
}
