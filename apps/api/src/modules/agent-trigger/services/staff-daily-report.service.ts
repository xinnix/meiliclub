import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { COPILOT_TASK_TYPE_META, scrubWechatPlaceholder } from '@meiliclub/shared';
import type { StaffAccount } from '@meiliclub/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { StaffAiTextService } from '../../staff/services/staff-ai-text.service';
import { StaffTasksService, dayRange } from '../../staff/services/staff-tasks.service';
import { buildStaffTaskScopeWhere } from '../../staff/services/staff-task-scope.service';
import { normalizeStaffIdentities, type StaffIdentity } from '../../staff/staff.tokens';
import { STAFF_DAILY_REPORT_READY, type StaffDailyReportReadyPayload } from './agent-run-events';
import { staffDayKey } from '../../staff/services/staff-today.service';

/** 单人日报子 run 的 AgentRun 输出（契约 shared StaffDailyReportRunOutputSchema） */
export interface StaffDailyReportPersonOutput {
  date: string;
  person: { name: string; scope: string; dealerName: string };
  counts: { todo: number; done: number; overdue: number; urgent: number };
  summary: { title: string; rows: Array<Record<string, unknown>> };
  anomalies: {
    overdueTotal: number;
    urgedTotal: number;
    overdueTasks: Array<Record<string, unknown>>;
    urgedTasks: Array<Record<string, unknown>>;
  };
  narrative: string | null;
  degraded: boolean;
}

/** 父 run 聚合输出（契约 shared StaffDailyReportFanoutRunOutputSchema） */
interface FanoutOutput {
  date: string;
  generated: number;
  degraded: number;
  failed: number;
  persons: Array<{ runId: string; staffAccountId: string; name: string; scope: string }>;
}

/** 扇出目标行（isActive 且 scope∈{DEALER,STORE}；HQ 先不做、美导(SELF)不收） */
const FANOUT_SCOPES: string[] = ['DEALER', 'STORE'];
const FANOUT_WHERE = { isActive: true, scope: { in: FANOUT_SCOPES } };

/** 扇出消费的收窄行形状（select 白名单；不含 phone——手机号只在 wecom listener 映射查询出现） */
type FanoutAccount = Pick<
  StaffAccount,
  'id' | 'staffExtId' | 'name' | 'scope' | 'dealerId' | 'dealerName' | 'identities'
>;

/** 异常块明细条数上限（日报是提醒不是清单，全文在 AgentRun 审计里） */
const ANOMALY_DETAIL_LIMIT = 5;

/** 催办扫描窗口（PENDING 前 N 条，优先级降序；口径注释见 gatherPersonData） */
const PENDING_WINDOW = 200;

/** 模型人设按范围两版（早报先例的晚间版；数字只准引用给定 JSON，不做算术） */
const SYSTEM_PROMPTS: Record<'STORE' | 'DEALER', string> = {
  STORE:
    '你是门店店长的日报助手。根据给定 JSON（counts 完成情况、summary.rows 按员工汇总、anomalies 异常）' +
    '写一段 160 字以内的中文晚间日报：先报完成情况（引用给定数字），再点名异常（逾期/被催办任务），' +
    '最后给 1-2 条明天建议动作。数字只能引用给定值，不得自行计算或编造；不要出现手机号等隐私信息。只输出日报正文。',
  DEALER:
    '你是经销商负责人的日报助手。根据给定 JSON（counts 完成情况、summary.rows 按门店汇总、anomalies 异常）' +
    '写一段 160 字以内的中文晚间日报：先报辖区完成情况（引用给定数字），再点名异常（逾期/被催办任务），' +
    '最后给 1-2 条明天建议动作。数字只能引用给定值，不得自行计算或编造；不要出现手机号等隐私信息。只输出日报正文。',
};

/**
 * 员工日报扇出生成（M4-B）：一次 STAFF_DAILY_REPORT 触发内按 staff_accounts
 * （isActive 且 scope=DEALER/STORE）逐人生成一条独立子 AgentRun（审计壳与父 run 同表）。
 *
 * - 数字全部服务端取数（stats 口径 = StaffTaskScopeService 纯函数 + StaffTasksService.stats），
 *   范围由 staff_accounts 行服务端解析，取数入参无范围参数（红线）；
 * - 叙事走 staff_daily_report 场景（StaffAiTextService：模型故障/未启用退模板文案，
 *   模板含数字，且自带 StaffAgentRun 审计 status=DEGRADED——AgentRunStatus 枚举不动）；
 * - 单人失败 try/catch 隔离：落 FAILED 子 run，不拖垮整批（父 run 仍成功、逐人事件照发）；
 * - 手机号不进模型上下文/事件/审计：扇出查询不取 phone，映射在 wecom 侧 listener 内做。
 * 推送不在本服务（AgentTriggerModule 依赖图红线）：逐人发 STAFF_DAILY_REPORT_READY，
 * wecom 模块 listener 订阅后映射 + message/send + 回写 output.push。
 */
@Injectable()
export class StaffDailyReportService {
  private readonly logger = new Logger(StaffDailyReportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: StaffTasksService,
    private readonly ai: StaffAiTextService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async generateForRun(triggerId: string): Promise<FanoutOutput> {
    const now = new Date();
    const date = staffDayKey(now);
    const accounts = await this.prisma.staffAccount.findMany({
      where: FANOUT_WHERE,
      orderBy: [{ scope: 'asc' }, { dealerId: 'asc' }],
      // select 收窄：扇出链路连 phone 都不取（手机号只在 wecom listener 的映射查询出现）
      select: {
        id: true,
        staffExtId: true,
        name: true,
        scope: true,
        dealerId: true,
        dealerName: true,
        identities: true,
      },
    });

    const persons: FanoutOutput['persons'] = [];
    let degraded = 0;
    let failed = 0;
    for (const account of accounts) {
      try {
        const { runId, isDegraded } = await this.generateForPerson(triggerId, account, date);
        persons.push({
          runId,
          staffAccountId: account.id,
          name: account.name,
          scope: account.scope,
        });
        if (isDegraded) degraded++;
      } catch (err: any) {
        // 单人失败隔离：子 run 置 FAILED（审计单行；runId 未建出则补一条 FAILED 行），继续下一人
        failed++;
        const errorMsg = `员工日报生成失败 ${account.name}(staff#${account.staffExtId}): ${String(
          err?.message ?? err,
        ).slice(0, 4000)}`;
        const write = err?.runId
          ? this.prisma.agentRun.update({
              where: { id: err.runId },
              data: {
                status: 'FAILED',
                finishedAt: new Date(),
                ...(typeof err?.durationMs === 'number' ? { durationMs: err.durationMs } : {}),
                error: errorMsg,
              },
            })
          : this.prisma.agentRun.create({
              data: {
                triggerId,
                action: 'STAFF_DAILY_REPORT',
                status: 'FAILED',
                finishedAt: new Date(),
                error: errorMsg,
              },
            });
        await write.catch(() => undefined);
        this.logger.warn(`员工日报单人生成失败 ${account.name}: ${err?.message}（不拖垮整批）`);
      }
    }
    return { date, generated: persons.length, degraded, failed, persons };
  }

  /** 单人生成：建子 run → 范围取数 → 模型叙事（退模板）→ 终态回写 → 发逐人推送事件 */
  private async generateForPerson(
    triggerId: string,
    account: FanoutAccount,
    date: string,
  ): Promise<{ runId: string; isDegraded: boolean }> {
    const started = Date.now();
    const run = await this.prisma.agentRun.create({
      data: { triggerId, action: 'STAFF_DAILY_REPORT', status: 'RUNNING' },
    });
    try {
      const staff = this.toIdentity(account);
      const data = await this.gatherPersonData(staff, new Date());
      const fallback = this.buildFallbackText(data);
      const built = await this.ai.generate({
        sceneKey: 'staff_daily_report',
        staff,
        systemPrompt: SYSTEM_PROMPTS[account.scope as 'STORE' | 'DEALER'] ?? SYSTEM_PROMPTS.STORE,
        userContent: JSON.stringify(data),
        fallbackText: fallback,
        refType: 'agentRun',
        refId: run.id,
      });

      const output: StaffDailyReportPersonOutput = {
        date,
        person: { name: account.name, scope: account.scope, dealerName: account.dealerName },
        counts: data.counts,
        summary: data.summary,
        anomalies: data.anomalies,
        narrative: built.text,
        degraded: built.degraded,
      };
      await this.prisma.agentRun.update({
        where: { id: run.id },
        data: {
          status: 'SUCCEEDED',
          finishedAt: new Date(),
          durationMs: Date.now() - started,
          output: output as never,
        },
      });
      this.eventEmitter.emit(STAFF_DAILY_REPORT_READY, {
        runId: run.id,
        staffAccountId: account.id,
        date,
        narrative: built.text,
      } satisfies StaffDailyReportReadyPayload);
      return { runId: run.id, isDegraded: built.degraded };
    } catch (err: any) {
      // 终态回写交给扇出层（err.runId 定位本 run），这里只标记归属后原样上抛（避免双 FAILED 行）
      (err as any).runId = run.id;
      (err as any).durationMs = Date.now() - started;
      throw err;
    }
  }

  /** staff_accounts 影子行 → 会话同形身份（stats 范围逻辑的服务端复用入口） */
  private toIdentity(account: FanoutAccount): StaffIdentity {
    return {
      accountId: account.id,
      staffExtId: account.staffExtId,
      scope: account.scope as StaffIdentity['scope'],
      dealerId: account.dealerId,
      name: account.name,
      identities: normalizeStaffIdentities(account.identities),
    };
  }

  /**
   * 范围取数（服务端解析，无范围入参）：
   * - counts 四计数照早报口径（todo/done/overdue/urgent）；
   * - summary 复用 StaffTasksService.stats（STORE 按员工 / DEALER 按门店 rows）；
   * - anomalies：逾期明细 + 被催办任务（payload.urgeCount ≥1，JS 过滤不踩 JSON path 查询）。
   */
  private async gatherPersonData(staff: StaffIdentity, now: Date) {
    const scopeWhere = buildStaffTaskScopeWhere(staff);
    const day = dayRange(now);
    const startedAt = day.start;

    const [todo, done, overdue, urgent, stats, overdueTasks, pendingTasks] = await Promise.all([
      this.prisma.copilotTask.count({ where: { AND: [scopeWhere, { status: 'PENDING' }] } }),
      this.prisma.copilotTask.count({
        where: { AND: [scopeWhere, { status: 'DONE', doneAt: { gte: startedAt } }] },
      }),
      this.prisma.copilotTask.count({
        where: { AND: [scopeWhere, { status: 'PENDING', triggerAt: { lt: startedAt } }] },
      }),
      this.prisma.copilotTask.count({
        where: { AND: [scopeWhere, { status: 'PENDING', priority: { gte: 20 } }] },
      }),
      this.tasks.stats(staff),
      this.prisma.copilotTask.findMany({
        where: { AND: [scopeWhere, { status: 'PENDING', triggerAt: { lt: startedAt } }] },
        orderBy: { triggerAt: 'asc' },
        take: ANOMALY_DETAIL_LIMIT,
        select: { id: true, title: true, taskType: true, triggerAt: true, priority: true },
      }),
      this.prisma.copilotTask.findMany({
        where: { AND: [scopeWhere, { status: 'PENDING' }] },
        orderBy: [{ priority: 'desc' }, { triggerAt: 'asc' }],
        take: PENDING_WINDOW,
        select: { id: true, title: true, triggerAt: true, priority: true, payload: true },
      }),
    ]);

    // 催办标记在 payload（urge 计数）：取 PENDING 前 PENDING_WINDOW 条（优先级降序）JS 过滤——
    // 窗口即计数口径（>WINDOW 的极端积压下可能低估，提醒语义可接受；员工端量级远低于此）
    const urgedAll = pendingTasks.filter(
      (t) => typeof (t.payload as any)?.urgeCount === 'number' && (t.payload as any).urgeCount > 0,
    );
    const urged = urgedAll.slice(0, ANOMALY_DETAIL_LIMIT).map((t) => ({
      id: t.id,
      title: scrubWechatPlaceholder(t.title),
      urgeCount: (t.payload as any).urgeCount as number,
      triggerAt: t.triggerAt.toISOString(),
      priority: t.priority,
    }));

    return {
      date: staffDayKey(now),
      counts: { todo, done, overdue, urgent },
      summary: {
        title: stats.summary.title,
        rows: (stats.summary.rows ?? []) as Array<Record<string, unknown>>,
      },
      anomalies: {
        overdueTotal: overdue,
        urgedTotal: urgedAll.length,
        overdueTasks: overdueTasks.map((t) => ({
          id: t.id,
          title: scrubWechatPlaceholder(t.title),
          taskType: t.taskType,
          taskTypeLabel: COPILOT_TASK_TYPE_META[t.taskType]?.label ?? t.taskType,
          triggerAt: t.triggerAt.toISOString(),
          priority: t.priority,
        })),
        urgedTasks: urged,
      },
    };
  }

  /** 模板兜底文案（模型故障/未启用时退此段；模板同样含数字——早报先例） */
  private buildFallbackText(data: {
    counts: { todo: number; done: number; overdue: number; urgent: number };
    anomalies: { overdueTotal: number; urgedTotal: number };
  }): string {
    const { counts, anomalies } = data;
    const parts = [
      `今日完成 ${counts.done} 件、待办 ${counts.todo} 件（逾期 ${counts.overdue}、紧急 ${counts.urgent}）。`,
    ];
    if (anomalies.overdueTotal > 0) {
      parts.push(`有 ${anomalies.overdueTotal} 条任务已逾期，建议明早优先清理。`);
    }
    if (anomalies.urgedTotal > 0) {
      parts.push(`${anomalies.urgedTotal} 条任务被催办过，请尽快反馈进展。`);
    }
    if (anomalies.overdueTotal === 0 && anomalies.urgedTotal === 0) {
      parts.push('无逾期与催办事项，明天保持节奏。');
    }
    return parts.join('');
  }
}
