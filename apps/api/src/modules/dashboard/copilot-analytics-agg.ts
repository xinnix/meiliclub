import { PrismaService } from '../../prisma/prisma.service';

/**
 * 采纳率报表聚合（纯函数，照 llm-usage-agg.ts 先例）：
 * 拉时间窗内全量 SendEvent 行（单商家量级小，每日数十条）后 JS 透视出
 * 汇总/按日趋势/按销售细分/按策略四块。
 *
 * 口径（2026-10-24 拍板：动作口径）：
 * - 分母 = SendEvent 动作总数（发送 + 复制事件）。mvp.md 原始公式「(复制+发送)/生成建议总数」
 *   的分母因生成动作不落库而不可得，精确口径待生成事件落库后另行切换。
 * - 强采纳率 strongRate = 发送(adopted=true) / 全部动作（与 dashboard 北极星口径一致）；
 *   复制占比 copyShare = 复制(adopted=false) / 全部动作（弱采纳观察）。
 * - 日桶 UTC+8：与 llm-trace 的 dayBucketUtc8 单源约定一致；SendEvent 无写时 day 列，
 *   此处对查询结果内联同款分桶逻辑（勿跨模块 import，避免拉入 Nest 依赖链）。
 */

export interface CopilotAnalyticsSummary {
  actions: number;
  sent: number;
  copied: number;
  strongRate: number;
  copyShare: number;
}

export interface CopilotAnalyticsTrendPoint extends CopilotAnalyticsSummary {
  day: string;
}

export interface CopilotAnalyticsMemberRow extends CopilotAnalyticsSummary {
  memberUserId: string;
  name: string;
  lastActiveAt: string;
}

export interface CopilotAnalyticsStrategyRow {
  strategy: string | null; // null = 上报未带/不在白名单，前端展示「未识别」
  actions: number;
  sent: number;
  copied: number;
  strongRate: number;
}

export interface CopilotAnalytics {
  since: string;
  until: string;
  summary: CopilotAnalyticsSummary;
  trend: CopilotAnalyticsTrendPoint[];
  byMember: CopilotAnalyticsMemberRow[];
  byStrategy: CopilotAnalyticsStrategyRow[];
}

/** UTC+8 日桶（YYYY-MM-DD）；同 llm-trace.service 的 dayBucketUtc8 */
function dayBucketUtc8(t: Date): string {
  return new Date(t.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
}

/** [from, to] 的连续 UTC+8 日桶序列（以 UTC+8 正午为锚点逐日推进，正午锚点下 UTC 日期 == UTC+8 日期） */
function dayRangeUtc8(from: Date, to: Date): string[] {
  const keys: string[] = [];
  const startMs = new Date(`${dayBucketUtc8(from)}T12:00:00+08:00`).getTime();
  const endMs = new Date(`${dayBucketUtc8(to)}T12:00:00+08:00`).getTime();
  for (let cur = startMs; cur <= endMs; cur += 24 * 3_600_000) {
    keys.push(new Date(cur).toISOString().slice(0, 10));
  }
  return keys;
}

const rate = (part: number, total: number) => (total > 0 ? part / total : 0);

type Counter = { sent: number; copied: number };
const bump = (c: Counter, isSent: boolean) => (isSent ? c.sent++ : c.copied++);

export async function computeCopilotAnalytics(
  prisma: PrismaService,
  days: 7 | 14 | 30,
  now: Date = new Date(),
): Promise<CopilotAnalytics> {
  const until = now;
  const since = new Date(until.getTime() - days * 24 * 3_600_000);

  const events = await prisma.sendEvent.findMany({
    where: { sentAt: { gte: since } },
    select: { memberUserId: true, strategy: true, adopted: true, sentAt: true },
    orderBy: { sentAt: 'asc' },
  });

  const summary: Counter = { sent: 0, copied: 0 };
  const byDay = new Map<string, Counter>();
  const byMember = new Map<string, Counter & { lastActiveAt: Date }>();
  const byStrategy = new Map<string, Counter>();

  for (const e of events) {
    const isSent = e.adopted; // adopted=true 发送（强采纳）；false 复制（弱采纳）
    bump(summary, isSent);

    const day = dayBucketUtc8(e.sentAt);
    const d = byDay.get(day) ?? { sent: 0, copied: 0 };
    bump(d, isSent);
    byDay.set(day, d);

    const m = byMember.get(e.memberUserId) ?? {
      sent: 0,
      copied: 0,
      lastActiveAt: e.sentAt,
    };
    bump(m, isSent);
    m.lastActiveAt = e.sentAt; // 行按 sentAt 升序，末次覆盖即最近活跃
    byMember.set(e.memberUserId, m);

    const sKey = e.strategy ?? '_none';
    const s = byStrategy.get(sKey) ?? { sent: 0, copied: 0 };
    bump(s, isSent);
    byStrategy.set(sKey, s);
  }

  // 销售姓名解析：SendEvent.memberUserId（企微 userid，无外键）→ Employee.wecomUserid
  const memberIds = [...byMember.keys()];
  const employees = memberIds.length
    ? await prisma.employee.findMany({
        where: { wecomUserid: { in: memberIds } },
        select: { wecomUserid: true, name: true },
      })
    : [];
  const nameMap = new Map(employees.map((e) => [e.wecomUserid, e.name]));

  const toSummary = (c: Counter): CopilotAnalyticsSummary => ({
    actions: c.sent + c.copied,
    sent: c.sent,
    copied: c.copied,
    strongRate: rate(c.sent, c.sent + c.copied),
    copyShare: rate(c.copied, c.sent + c.copied),
  });

  return {
    since: since.toISOString(),
    until: until.toISOString(),
    summary: toSummary(summary),
    trend: dayRangeUtc8(since, until).map((day) => {
      const c = byDay.get(day) ?? { sent: 0, copied: 0 };
      return { day, ...toSummary(c) };
    }),
    byMember: memberIds
      .map((id) => {
        const m = byMember.get(id)!;
        return {
          memberUserId: id,
          name: nameMap.get(id) ?? id, // 无 Employee 档案时回退显示企微 userid
          lastActiveAt: m.lastActiveAt.toISOString(),
          ...toSummary(m),
        };
      })
      .sort((a, b) => b.actions - a.actions),
    byStrategy: [...byStrategy.entries()]
      .map(([key, c]) => ({
        strategy: key === '_none' ? null : key,
        ...toSummary(c),
      }))
      .sort((a, b) => b.actions - a.actions),
  };
}
