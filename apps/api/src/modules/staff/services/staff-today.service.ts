import { Injectable } from '@nestjs/common';
import { COPILOT_TASK_TYPE_META, scrubWechatPlaceholder } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../shared/services/redis.service';
import { StaffAiTextService } from './staff-ai-text.service';
import { StaffMonoClientService, type MonoOverview } from './staff-mono-client.service';
import { StaffTaskScopeService } from './staff-task-scope.service';
import type { StaffBusinessIdentity, StaffIdentity } from '../staff.tokens';

export interface StaffTodayTask {
  id: string;
  title: string | null;
  taskType: string;
  /** 任务类型中文标签（与 /api/staff/tasks 同一契约，前端直接展示） */
  taskTypeLabel: string;
  status: string;
  priority: number;
  triggerAt: string;
  subjectType: string;
  subjectRef: string | null;
  actionKey: string | null;
  outcome: string | null;
}

/** 速览指标（design §2：value 为服务端格式化展示串，客户端不计算） */
export interface StaffGlanceMetric {
  /** 供后续跳转数据页用，P1 只透传 */
  key: string;
  label: string;
  value: string;
  delta?: string;
  tone?: '' | 'up' | 'warn';
}

export interface StaffTodayView {
  /** YYYY-MM-DD（UTC+8 口径，与全仓日桶一致） */
  date: string;
  /** 早报正文（模型故障退模板文案） */
  briefing: string;
  degraded: boolean;
  todos: StaffTodayTask[];
  glance: {
    // 平铺四计数：老 staffapp 兜底渲染仍读它（契约兼容超集，勿删）
    pendingCount: number;
    doneTodayCount: number;
    overdueCount: number;
    urgentCount: number;
    // P1 角色化：新客户端兜底读 counts；metrics 按角色形态 0-4 条（HQ/未知形态为 []）
    counts: {
      pendingCount: number;
      doneTodayCount: number;
      overdueCount: number;
      urgentCount: number;
    };
    metrics: StaffGlanceMetric[];
  };
  cached: boolean;
}

/**
 * 角色形态（P1 design §1）：只用 scope×identities 推导，不解析 roles 中文标签。
 * guide 优先于 expert（与 mono 范围解析判定顺序一致）；HQ / SELF 无身份 = 不形态化。
 */
export type StaffTodayForma = 'trainer' | 'beautician' | 'manager' | 'owner';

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
 * 早报人设按形态四版（P1 design §4；场景配置后续接管，先服务内常量表）。
 * HQ / 未知形态兜底沿用原「门店店长」文案（与 manager 同版）。
 */
const STAFF_TODAY_PERSONAS: Record<StaffTodayForma, string> = {
  beautician:
    '你是门店美容师的工作助手。根据下面的今日待办与速览，写一段 100 字以内的中文早报：' +
    '先说今天先回访哪些顾客、顾客要点与积分到账情况，再提醒逾期事项。不要编造数据，只依据提供的清单，语气简洁可执行。',
  trainer:
    '你是经销商美导的工作助手。根据下面的今日待办与速览，写一段 100 字以内的中文早报：' +
    '先说业绩登记进展与今天要重点跑哪几家门店，再提醒逾期事项。不要编造数据，只依据提供的清单，语气简洁可执行。',
  manager:
    '你是门店店长的工作助手。根据下面的今日待办与速览，写一段 100 字以内的中文早报：' +
    '先说今天先做哪三件、为什么，再提醒逾期事项。不要编造数据，只依据提供的清单，语气简洁可执行。',
  owner:
    '你是经销商负责人的工作助手。根据下面的今日待办与速览，写一段 100 字以内的中文早报：' +
    '先说今天辖区要盯哪几家门店、库存与预警情况，再提醒逾期事项。不要编造数据，只依据提供的清单，语气简洁可执行。',
};

/**
 * 员工端「今天」（拆分方案 §4.8 / D1 item 4；P1 角色化 design §1-§4）：
 * - 当天首开生成早报（staff_today 场景），结果当日缓存（Redis + 进程内兜底）；
 * - 模型不可用/未启用/异常 → 退模板「今天有 N 件待办，最紧要的是 X」；
 * - 今日待办 = 按范围过滤的 PENDING 任务（triggerAt <= 当日结束），优先级降序；
 * - glance = 平铺四计数（老客户端兜底）+ counts（新客户端兜底）+ metrics（按形态 0-4 条）：
 *   mono 只读通道 queryOverview 提供售出/库存/在途与个人业绩/积分（失败降级仅本地计数，
 *   不阻塞 today 响应，degraded 只表达 AI 文本降级）。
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
    private readonly mono: StaffMonoClientService,
  ) {}

  async getToday(staff: StaffIdentity, now: Date = new Date()): Promise<StaffTodayView> {
    const date = staffDayKey(now);
    // v2：早报/标题清洗 wx_ 占位后换键，避免当日旧缓存（含原始 id）继续命中
    const cacheKey = `staff:today:v2:${staff.accountId}:${date}`;
    const cached = await this.readCache(cacheKey);
    if (cached) return { ...cached, cached: true };

    const forma = this.resolveForma(staff);
    const [
      tasks,
      pendingCount,
      doneTodayCount,
      overdueCount,
      urgentCount,
      // 美容师形态加「今日待办回访」计数（design §3：follow/after/repurchase 三类）
      followUpCount,
      // mono 概览（失败降级 null → metrics 仅本地计数项）
      overview,
    ] = await Promise.all([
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
      forma === 'beautician'
        ? this.prisma.copilotTask.count({
            where: this.scope.with(staff, {
              status: 'PENDING',
              taskType: { in: ['STAFF_FOLLOW_UP', 'AFTERSALE_VISIT', 'REPURCHASE_REMIND'] },
            }),
          })
        : Promise.resolve(0),
      forma ? this.mono.queryOverview(staff.staffExtId).catch(() => null) : Promise.resolve(null),
    ]);
    const todos: StaffTodayTask[] = tasks.map((t) => ({
      id: t.id,
      title: scrubWechatPlaceholder(t.title),
      taskType: t.taskType,
      taskTypeLabel: COPILOT_TASK_TYPE_META[t.taskType]?.label ?? t.taskType,
      status: t.status,
      priority: t.priority,
      triggerAt: t.triggerAt.toISOString(),
      subjectType: t.subjectType,
      subjectRef: t.subjectRef,
      actionKey: t.actionKey,
      outcome: t.outcome,
    }));
    const counts = { pendingCount, doneTodayCount, overdueCount, urgentCount };
    const metrics = this.buildMetrics(forma, counts, doneTodayCount, followUpCount, overview);
    // 兼容超集：平铺四键（老 staffapp 兜底）+ counts（新客户端兜底）+ metrics（按形态）
    const glance = { ...counts, counts, metrics };

    const top = todos[0]?.title ?? '暂无待办';
    const fallbackText = `今天有 ${todos.length} 件待办，最紧要的是「${top}」，先把这件做完。`;
    const built = await this.ai.generate({
      sceneKey: 'staff_today',
      staff,
      systemPrompt: forma ? STAFF_TODAY_PERSONAS[forma] : STAFF_TODAY_PERSONAS.manager,
      userContent: JSON.stringify({
        date,
        forma: forma ?? 'HQ',
        todos: todos.map((t) => ({ title: t.title, type: t.taskType, priority: t.priority })),
        glance: { counts, metrics },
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

  /**
   * 形态推导（P1 design §1）：只用 scope + identities，guide 优先于 expert，
   * 不解析 roles 里的中文标签。HQ 与 SELF 无业务身份 → null（不形态化，仅 counts）。
   */
  private resolveForma(staff: StaffIdentity): StaffTodayForma | null {
    const identities: StaffBusinessIdentity[] = Array.isArray(staff.identities)
      ? staff.identities
      : [];
    if (staff.scope === 'STORE') return 'manager';
    if (staff.scope === 'DEALER') return 'owner';
    if (staff.scope === 'SELF') {
      if (identities.includes('guide')) return 'trainer';
      if (identities.includes('expert')) return 'beautician';
    }
    return null;
  }

  /**
   * 按形态组 metrics（P1 design §3）。mono 指标缺失（null = 不适用/扩展未上线/通道失败）
   * 直接跳过该格，不造 0；本地指标恒在（count 与完成率）。
   */
  private buildMetrics(
    forma: StaffTodayForma | null,
    counts: StaffTodayView['glance']['counts'],
    doneTodayCount: number,
    followUpCount: number,
    overview: MonoOverview | null,
  ): StaffGlanceMetric[] {
    if (!forma) return [];
    const num = (
      v: number | null | undefined,
      key: string,
      label: string,
      tone: '' | 'up' | 'warn' = '',
    ): StaffGlanceMetric | null =>
      v === null || v === undefined ? null : { key, label, value: String(v), tone };
    const rate = (label: string, key: string): StaffGlanceMetric => {
      const total = doneTodayCount + counts.pendingCount;
      return {
        key,
        label,
        value: total === 0 ? '—' : `${Math.round((doneTodayCount / total) * 100)}%`,
        tone: '',
      };
    };

    switch (forma) {
      case 'trainer':
        return [
          num(overview?.myPerformanceMonth, 'myPerformanceMonth', '本月登记业绩'),
          { key: 'pendingCount', label: '今日待办', value: String(counts.pendingCount), tone: '' },
        ].filter((m): m is StaffGlanceMetric => m !== null);
      case 'beautician':
        return [
          num(overview?.mySalePoints, 'mySalePoints', '我的销售积分余额'),
          num(overview?.soldToday, 'soldToday', '本店今日售出'),
          {
            key: 'followUpCount',
            label: '今日待办回访',
            value: String(followUpCount),
            tone: '',
          },
        ].filter((m): m is StaffGlanceMetric => m !== null);
      case 'manager':
        return [
          num(overview?.soldToday, 'soldToday', '本店今日售出'),
          num(overview?.transfersInFlight, 'transfersInFlight', '在途单'),
          num(
            overview?.warningCount,
            'warningCount',
            '低库存品种',
            overview && overview.warningCount > 0 ? 'warn' : '',
          ),
          rate('店内任务完成率', 'taskCompletionRate'),
        ].filter((m): m is StaffGlanceMetric => m !== null);
      case 'owner':
        return [
          num(overview?.soldToday, 'soldToday', '辖区今日售出'),
          num(
            overview?.warningCount,
            'warningCount',
            '辖区库存预警',
            overview && overview.warningCount > 0 ? 'warn' : '',
          ),
          num(overview?.transfersInFlight, 'transfersInFlight', '在途单'),
          rate('辖区任务完成率', 'taskCompletionRate'),
        ].filter((m): m is StaffGlanceMetric => m !== null);
    }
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
