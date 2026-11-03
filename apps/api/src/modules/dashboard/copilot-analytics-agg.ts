import { PrismaService } from '../../prisma/prisma.service';

/**
 * 采纳率报表聚合（纯函数，照 llm-usage-agg.ts 先例）：
 * 拉时间窗内全量 SendEvent 行（单商家量级小，每日数十条）后 JS 透视出
 * 汇总/按日趋势/按来源细分/AI 话术风格细分/按销售细分。
 *
 * 口径（2026-10-29 拍板：来源分层，替代 2026-10-24 的单一动作口径）：
 * - SendEvent.source 四类：COPILOT（AI 话术）/ TASK（任务跟进话术）/ PRODUCT_CARD / COUPON_CARD（推荐 Tab 卡片）。
 *   NULL = 两 Tab 改版前旧数据（迁移已按 strategy/msgType 回填，仅极早期残留）。
 * - 话术口径（北极星）：分母 = 话术动作总数（话术发送+复制）；
 *   textStrongRate = 话术发送 / 话术动作，PRD「≥40%」目标线在此口径下成立。
 * - 总体口径：strongRate = 全来源发送 / 全部动作（大盘观察，含卡片）。
 * - 卡片只有发送路径（复制弱采纳仅存在于话术），cardSent 只看量不算比率——
 *   动作口径下卡片比率恒 100%，属口径陷阱，前端对该行/该列不展示比率。
 * - 精确口径（2026-11-02 生成事件落库）：msgType='generated' 行 = 一次话术生成成功
 *   （仅 COPILOT/TASK 有生成语义；卡片只有发送路径）。生成行不进动作口径的
 *   sent/copied（现有指标逐字节不变），单列 generated；textPreciseRate = 话术发送 /
 *   话术生成 =「生成话术被销售实际发送的比例」（PRD 北极星原始定义）。
 *   **观察口径，未切北极星**——与 textStrongRate 并列展示，观察后再拍板切换。
 * - 日桶 UTC+8：与 llm-trace 的 dayBucketUtc8 单源约定一致；SendEvent 无写时 day 列，
 *   此处对查询结果内联同款分桶逻辑（勿跨模块 import，避免拉入 Nest 依赖链）。
 */

export interface CopilotAnalyticsSummary {
  actions: number; // 全来源动作总数（生成事件不计入）
  sent: number; // 发送（全来源，强采纳）
  copied: number; // 复制（全来源；仅话术有复制路径）
  strongRate: number; // 总体采纳率 = sent / actions
  copyShare: number; // 复制占比 = copied / actions
  textActions: number; // 话术动作（COPILOT+TASK 的发送+复制）
  textSent: number; // 话术发送
  textStrongRate: number; // 话术采纳率（现行北极星口径，≥40% 目标线）
  cardSent: number; // 卡片发送量（PRODUCT_CARD+COUPON_CARD，仅观察量）
  generated: number; // 话术生成数（msgType='generated'，精确口径分母）
  textPreciseRate: number; // 精确采纳率 = textSent / generated（观察口径，未切北极星）
}

export interface CopilotAnalyticsTrendPoint extends CopilotAnalyticsSummary {
  day: string;
}

export interface CopilotAnalyticsMemberRow {
  memberUserId: string;
  name: string;
  lastActiveAt: string;
  actions: number; // 全来源动作
  textSent: number; // 话术发送
  copied: number;
  cardSent: number;
  textStrongRate: number; // 话术口径（现行北极星，不混卡片）
  generated: number; // 话术生成数
  textPreciseRate: number; // 精确口径（观察）
}

export interface CopilotAnalyticsSourceRow {
  source: string | null; // null = 改版前未分类残留，前端展示「改版前」
  actions: number;
  sent: number;
  copied: number;
  strongRate: number; // 卡片行恒 1（仅发送路径），前端不展示
}

export interface CopilotAnalyticsStyleRow {
  strategy: string | null; // null = 上报未带/不在白名单，前端展示「未识别」；仅统计 COPILOT 来源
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
  bySource: CopilotAnalyticsSourceRow[];
  byCopilotStyle: CopilotAnalyticsStyleRow[];
  byMember: CopilotAnalyticsMemberRow[];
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

/** 基础计数：sent/copied 之外单列 cardSent（卡片只有发送）与 generated（生成事件），供双口径剥离 */
type Counter = { sent: number; copied: number; cardSent: number; generated: number };
const EMPTY: Counter = { sent: 0, copied: 0, cardSent: 0, generated: 0 };
const isCardSource = (source: string | null) =>
  source === 'PRODUCT_CARD' || source === 'COUPON_CARD';

/** 从混合来源计数拆出话术口径（复制仅存在于话术：textActions = textSent + copied）+ 精确口径 */
function withTextRate(c: Counter): CopilotAnalyticsSummary {
  const textSent = c.sent - c.cardSent;
  const textActions = textSent + c.copied;
  return {
    actions: c.sent + c.copied,
    sent: c.sent,
    copied: c.copied,
    strongRate: rate(c.sent, c.sent + c.copied),
    copyShare: rate(c.copied, c.sent + c.copied),
    textActions,
    textSent,
    textStrongRate: rate(textSent, textActions),
    cardSent: c.cardSent,
    generated: c.generated,
    textPreciseRate: rate(textSent, c.generated),
  };
}

export async function computeCopilotAnalytics(
  prisma: PrismaService,
  days: 7 | 14 | 30,
  now: Date = new Date(),
): Promise<CopilotAnalytics> {
  const until = now;
  const since = new Date(until.getTime() - days * 24 * 3_600_000);

  const events = await prisma.sendEvent.findMany({
    where: { sentAt: { gte: since } },
    select: {
      memberUserId: true,
      source: true,
      strategy: true,
      adopted: true,
      msgType: true,
      sentAt: true,
    },
    orderBy: { sentAt: 'asc' },
  });

  const total: Counter = { ...EMPTY };
  const byDay = new Map<string, Counter>();
  const byMember = new Map<string, Counter & { lastActiveAt: Date }>();
  const bySource = new Map<string, Counter>();
  const byStyle = new Map<string, Counter>();

  const counterOf = <T>(map: Map<string, T>, key: string, make: () => T): T => {
    let v = map.get(key);
    if (!v) {
      v = make();
      map.set(key, v);
    }
    return v;
  };

  for (const e of events) {
    const isGeneration = e.msgType === 'generated'; // 生成事件：单列不进动作口径
    const isSent = e.adopted; // adopted=true 发送（强采纳）；false 复制（弱采纳）
    const source = (e.source as string | null) ?? null;
    const card = isCardSource(source);

    const bump = (c: Counter) => {
      if (isGeneration) c.generated++;
      else if (isSent) c.sent++;
      else c.copied++;
      if (card) c.cardSent++;
    };

    bump(total);
    bump(counterOf(byDay, dayBucketUtc8(e.sentAt), () => ({ ...EMPTY })));

    // 行按 sentAt 升序，末次覆盖即最近活跃
    const m = counterOf(byMember, e.memberUserId, () => ({
      ...EMPTY,
      lastActiveAt: e.sentAt,
    }));
    bump(m);
    m.lastActiveAt = e.sentAt;

    bump(counterOf(bySource, source ?? '_none', () => ({ ...EMPTY })));

    // 风格子维度只统计 AI 话术来源（TASK 话术无 strategy，不混入）
    if (source === 'COPILOT') {
      bump(counterOf(byStyle, e.strategy ?? '_none', () => ({ ...EMPTY })));
    }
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

  return {
    since: since.toISOString(),
    until: until.toISOString(),
    summary: withTextRate(total),
    trend: dayRangeUtc8(since, until).map((day) => ({
      day,
      ...withTextRate(byDay.get(day) ?? EMPTY),
    })),
    bySource: [...bySource.entries()]
      .map(([key, c]) => ({
        source: key === '_none' ? null : key,
        actions: c.sent + c.copied,
        sent: c.sent,
        copied: c.copied,
        strongRate: rate(c.sent, c.sent + c.copied), // 卡片行恒 1，前端不展示
      }))
      .sort((a, b) => b.actions - a.actions),
    byCopilotStyle: [...byStyle.entries()]
      .map(([key, c]) => ({
        strategy: key === '_none' ? null : key,
        actions: c.sent + c.copied,
        sent: c.sent,
        copied: c.copied,
        strongRate: rate(c.sent, c.sent + c.copied),
      }))
      .sort((a, b) => b.actions - a.actions),
    byMember: memberIds
      .map((id) => {
        const m = byMember.get(id)!;
        const { lastActiveAt, ...c } = m;
        return {
          memberUserId: id,
          name: nameMap.get(id) ?? id, // 无 Employee 档案时回退显示企微 userid
          lastActiveAt: lastActiveAt.toISOString(),
          ...withTextRate(c), // actions/sent/copied/copyShare/cardSent + strongRate 话术口径
        };
      })
      .sort((a, b) => b.actions - a.actions),
  };
}
