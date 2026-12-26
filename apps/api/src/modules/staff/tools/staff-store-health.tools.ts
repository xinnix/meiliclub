import { z } from 'zod';
import { STORE_HEALTH_DATE_RE, type StoreHealthSnapshot } from '@meiliclub/shared';
import type { AgentToolDef } from '../../agent-runtime/tools/types';
import { ForbiddenBusinessException } from '../../../core/exceptions';
import { staffIdentityFromCtx } from './staff-task.tools';
import type { StaffStoreHealthService } from '../services/staff-store-health.service';

/**
 * 员工端门店健康度问数工具（H4，只读）。
 *
 * 底线（照 staff-performance / staff-store-visit 先例）：
 * - 数字只来自 store_health_snapshots 快照（T+1，每日 04:00 出昨日），工具不做任何写操作；
 * - inputSchema 的 storeExternalId 只是目标线索（同 beauticianExternalId 形态），范围判定
 *   全部服务端：staffIdentityFromCtx 取会话身份 → StaffStoreHealthService.listForStaff
 *   按 HQ=全部 / DEALER=辖区 / STORE·SELF=本店 过滤，模型拿不到范围参数；
 * - 越权/查无礼貌拒答（refused 出参），不 throw 断流；环比、均值、分档汇总全部在
 *   工具侧算好（模型不算数，只照 summary/window 口述）；
 * - 多店列表按健康分从低到高截前 MAX_STORE_ROWS 家（worst-first），汇总（分档分布/均值）
 *   覆盖全量，防大结果爆上下文。
 */

const MAX_DAYS = 30;
const MAX_STORE_ROWS = 8;

/** 分→元的指标键（出参附 valueYuan/prevValueYuan 字符串，避免 LLM 做算术） */
const FEN_KEYS = new Set(['attributedRevenueFen', 'performanceAmountFen', 'soldAmountFen']);

const GRADE_LABEL: Record<string, string> = {
  GREEN: '绿档',
  YELLOW: '黄档',
  RED: '红档',
  UNKNOWN: '数据不足',
};

export function buildStaffStoreHealthTools(storeHealth: StaffStoreHealthService): AgentToolDef[] {
  return [queryStoreHealthTool(storeHealth)];
}

function queryStoreHealthTool(storeHealth: StaffStoreHealthService): AgentToolDef {
  return {
    name: 'query_store_health',
    label: '门店健康度',
    platform: 'meiliclub',
    description:
      '查询门店健康度问数（只读）：五维色标（引流/到店/业绩/团队/顾客）+ 综合健康分 + 分档' +
      '（绿/黄/红）+ 指标环比。数据来自每日快照，T+1 口径——当日数据次日凌晨 4 点生成，' +
      '问「昨天」才有数。适用：员工问「昨天门店健康度怎么样」「XX 店健康分多少」「最近 7 天趋势」' +
      '这类经营问数。查某家店优先传 storeName（店名关键词，在可查范围内匹配）；门店/美容师身份' +
      '只能看本店；总部/经销商/美导可看全部/辖区下辖门店。不要调用本工具回答实时订单、库存或当天数据。',
    inputSchema: z.object({
      date: z
        .string()
        .regex(STORE_HEALTH_DATE_RE, 'date 须为 YYYY-MM-DD')
        .optional()
        .describe('数据日 YYYY-MM-DD（省略 = 昨日，UTC+8 口径；快照 T+1，当天无数据）'),
      days: z
        .number()
        .int()
        .min(1)
        .max(30)
        .optional()
        .describe('趋势窗口天数 1-30（省略 = 1，只看当日；>1 时出参附 window 逐日序列）'),
      storeExternalId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(
          '门店外部 id（仅总部/经销商/美导身份可指定；门店/美容师身份传了会被拒答，只能看本店）',
        ),
      storeName: z
        .string()
        .min(1)
        .max(64)
        .optional()
        .describe('门店名称关键词（按店名问某家店时传，在可查范围内做包含匹配）'),
    }),
    execute: async (args, ctx) => {
      const { date, days, storeExternalId, storeName } = (args ?? {}) as {
        date?: string;
        days?: number;
        storeExternalId?: number;
        storeName?: string;
      };
      const staff = staffIdentityFromCtx(ctx);
      // 美导（SELF + guide）在健康度域拥有经销商辖区视角（与 StaffStoreHealthService.listForStaff 对齐）；
      // 门店店长与非美导的 SELF（美容师）仅看本店。
      const isGuideRegionView = staff.scope === 'SELF' && staff.identities.includes('guide');
      const isOwnStoreOnly =
        staff.scope === 'STORE' || (staff.scope === 'SELF' && !isGuideRegionView);
      const effectiveScope = isGuideRegionView ? 'DEALER' : staff.scope;

      // days 直调防御收窄（注册表 zod 已限 1-30，这里再兜一层）
      const windowDays = Math.min(Math.max(Math.trunc(days ?? 1), 1), MAX_DAYS);
      const dataDate =
        typeof date === 'string' && STORE_HEALTH_DATE_RE.test(date) ? date : undefined;

      // 门店/美容师身份指定其他门店 → 礼貌拒答（不触 service）
      if (storeExternalId != null && isOwnStoreOnly) {
        return {
          refused: true,
          scope: effectiveScope,
          summary:
            '你是门店/个人身份，只能查看本店的门店健康度，无法查询其他门店。可以直接问' +
            '「昨天门店健康度怎么样」或「最近 7 天趋势」，我会用本店数据回答。',
        };
      }

      let res: Awaited<ReturnType<StaffStoreHealthService['listForStaff']>>;
      try {
        res = await storeHealth.listForStaff(staff, { date: dataDate, days: windowDays });
      } catch (err) {
        // 未关联门店档案等范围校验 403 → 可读文案拒答（不断流）
        const message =
          err instanceof ForbiddenBusinessException
            ? err.message
            : '门店健康度数据暂时取不到，请稍后再试';
        return { refused: true, scope: effectiveScope, summary: message };
      }

      const { dataDate: resolvedDate, items } = res;

      // 空快照：当日未生成 → 明确提示 T+1 节奏
      if (items.length === 0) {
        return {
          refused: false,
          scope: effectiveScope,
          dataDate: resolvedDate,
          stores: [],
          summary: `数据日 ${resolvedDate} 还没有门店健康快照。快照由系统每日 04:00 自动生成昨日数据（T+1），请明天再问，或指定更早的日期（date=YYYY-MM-DD）。`,
          hint: '当日快照尚未生成，每日 04:00 出昨日数据',
        };
      }

      // 店名线索：在服务端已收窄的范围内、按数据日行做包含匹配（范围判定仍全在 service；
      // days>1 时同店有多日行，匹配必须先按 dataDate 去重到店，防同名误判多家）
      const nameKeyword = typeof storeName === 'string' ? storeName.trim() : '';
      let scoped = items;
      if (nameKeyword.length > 0) {
        const kw = nameKeyword.toLowerCase();
        const matchedToday = items
          .filter((i) => i.date === resolvedDate && i.storeName.toLowerCase().includes(kw))
          .sort(byScoreAsc);
        if (matchedToday.length === 0) {
          const scopeNote = isOwnStoreOnly
            ? '门店/个人身份只能查看本店的健康度；'
            : staff.scope === 'DEALER' || isGuideRegionView
              ? '可查范围为辖区内门店；'
              : '可查范围为全部门店；';
          return {
            refused: true,
            scope: effectiveScope,
            dataDate: resolvedDate,
            summary:
              `在可查范围内没有找到名称含「${nameKeyword}」的门店（${scopeNote}数据日 ` +
              `${resolvedDate}，快照每日 04:00 出昨日数据）。请确认店名后再问。`,
          };
        }
        if (matchedToday.length > 1) {
          // 匹配多家：给紧凑候选列表（健康分低→高）让模型反问澄清，不附明细
          const matches = matchedToday.slice(0, MAX_STORE_ROWS).map((i) => ({
            storeExternalId: i.storeExternalId,
            storeName: i.storeName,
            totalScore: i.totalScore,
            grade: i.grade,
          }));
          return {
            refused: false,
            scope: effectiveScope,
            dataDate: resolvedDate,
            stores: matches,
            summary:
              `范围内有 ${matchedToday.length} 家门店名称含「${nameKeyword}」，已附前 ${matches.length} 家` +
              `（健康分从低到高）；请先确认是哪一家（报 storeExternalId 或完整店名）再问详情。`,
            hint: '店名匹配到多家门店，需澄清',
          };
        }
        scoped = items.filter((i) => i.storeExternalId === matchedToday[0].storeExternalId);
      }

      const singleStore = storeExternalId != null || nameKeyword.length > 0 || isOwnStoreOnly;

      // 指定门店 id（HQ/DEALER/美导）：在范围内找；找不到 = 越权或快照缺 → 拒答说明能问什么
      if (storeExternalId != null) {
        scoped = scoped.filter((i) => i.storeExternalId === String(storeExternalId));
        if (scoped.length === 0) {
          return {
            refused: true,
            scope: effectiveScope,
            dataDate: resolvedDate,
            summary:
              `没有查到门店 storeExternalId=${storeExternalId} 在 ${resolvedDate} 的健康快照：` +
              (staff.scope === 'DEALER' || isGuideRegionView
                ? '经销商/美导身份只能查询辖区内门店；'
                : '门店外部 id 可能有误，或该店当日快照缺失（快照每日 04:00 出昨日数据）；') +
              '请确认门店后再问。',
          };
        }
      }

      const window = windowDays > 1 ? buildWindow(scoped, singleStore) : undefined;
      const rowsOnDate = scoped.filter((i) => i.date === resolvedDate);
      const stores = rowsOnDate.slice().sort(byScoreAsc).slice(0, MAX_STORE_ROWS).map(toStoreRow);

      return {
        refused: false,
        scope: effectiveScope,
        dataDate: resolvedDate,
        stores,
        ...(window ? { window } : {}),
        ...buildSummary(resolvedDate, rowsOnDate, stores.length, windowDays, singleStore),
      };
    },
  };
}

// ─── 出参组装（数字全部工具侧算好，模型照抄）────────────────────────────

/** 分→元字符串（null 原样保留；不改动契约里的 value/prevValue 原值） */
function withYuan(metrics: StoreHealthSnapshot['metrics']): StoreHealthSnapshot['metrics'] {
  const out: StoreHealthSnapshot['metrics'] = {};
  for (const [key, entry] of Object.entries(metrics ?? {})) {
    if (entry && FEN_KEYS.has(key)) {
      out[key] = {
        ...entry,
        ...(entry.value != null ? { valueYuan: fenToYuanStr(entry.value) } : {}),
        ...(entry.prevValue != null ? { prevValueYuan: fenToYuanStr(entry.prevValue) } : {}),
      };
    } else {
      out[key] = entry;
    }
  }
  return out;
}

function fenToYuanStr(fen: number): string {
  return (fen / 100).toFixed(2).replace(/\.00$/, '');
}

function toStoreRow(item: StoreHealthSnapshot) {
  return {
    storeExternalId: item.storeExternalId,
    storeName: item.storeName,
    dealerExternalId: item.dealerExternalId ?? null,
    totalScore: item.totalScore,
    grade: item.grade,
    fiveScores: item.fiveScores,
    metrics: withYuan(item.metrics),
    missingMetrics: item.missingMetrics,
  };
}

/** 健康分升序（worst-first），null 尾 */
function byScoreAsc(a: StoreHealthSnapshot, b: StoreHealthSnapshot): number {
  if (a.totalScore == null && b.totalScore == null) return a.storeName.localeCompare(b.storeName);
  if (a.totalScore == null) return 1;
  if (b.totalScore == null) return -1;
  return a.totalScore - b.totalScore || a.storeName.localeCompare(b.storeName);
}

/**
 * 逐日序列（窗口 days>1）：单店口径 = 该店当日综合分/档；多店口径 = 当日有分门店均值
 * （1 位小数）+ 多数档（并列取更差档）。缺日不补。
 */
function buildWindow(
  items: StoreHealthSnapshot[],
  singleStore: boolean,
): Array<{ date: string; totalScore: number | null; grade: string }> {
  const byDate = new Map<string, StoreHealthSnapshot[]>();
  for (const item of items) {
    const bucket = byDate.get(item.date) ?? [];
    bucket.push(item);
    byDate.set(item.date, bucket);
  }
  const out: Array<{ date: string; totalScore: number | null; grade: string }> = [];
  for (const date of [...byDate.keys()].sort()) {
    const rows = byDate.get(date)!;
    if (singleStore) {
      const worstFirst = rows.slice().sort(byScoreAsc)[0];
      out.push({ date, totalScore: worstFirst.totalScore, grade: worstFirst.grade });
      continue;
    }
    const scored = rows.filter((r) => r.totalScore != null);
    const avg =
      scored.length > 0
        ? Math.round((scored.reduce((s, r) => s + (r.totalScore ?? 0), 0) / scored.length) * 10) /
          10
        : null;
    out.push({ date, totalScore: avg, grade: majorityGrade(rows) });
  }
  return out;
}

const GRADE_SEVERITY: Record<string, number> = { RED: 3, YELLOW: 2, GREEN: 1, UNKNOWN: 0 };

/** 多数档：GREEN/YELLOW/RED 按当日门店数取众数，并列取更差档；全 UNKNOWN → UNKNOWN */
function majorityGrade(rows: StoreHealthSnapshot[]): string {
  const count = new Map<string, number>();
  for (const r of rows) {
    if (r.grade === 'UNKNOWN') continue;
    count.set(r.grade, (count.get(r.grade) ?? 0) + 1);
  }
  if (count.size === 0) return 'UNKNOWN';
  let best = 'UNKNOWN';
  let bestN = -1;
  for (const [grade, n] of count) {
    if (n > bestN || (n === bestN && (GRADE_SEVERITY[grade] ?? 0) > (GRADE_SEVERITY[best] ?? 0))) {
      best = grade;
      bestN = n;
    }
  }
  return best;
}

/** summary/hint（覆盖全量统计，不受截断影响；均值 = 有分门店均值） */
function buildSummary(
  dataDate: string,
  rows: StoreHealthSnapshot[],
  shown: number,
  windowDays: number,
  singleStore: boolean,
): { summary: string; hint?: string } {
  const grades = { GREEN: 0, YELLOW: 0, RED: 0, UNKNOWN: 0 };
  let scoreSum = 0;
  let scoreCount = 0;
  for (const r of rows) {
    grades[r.grade in grades ? (r.grade as keyof typeof grades) : 'UNKNOWN'] += 1;
    if (r.totalScore != null) {
      scoreSum += r.totalScore;
      scoreCount += 1;
    }
  }
  const avg = scoreCount > 0 ? Math.round((scoreSum / scoreCount) * 10) / 10 : null;

  let summary: string;
  if (singleStore && rows.length === 1) {
    const r = rows[0];
    summary =
      `门店「${r.storeName}」${dataDate} 健康分 ${r.totalScore ?? '缺数'}（${GRADE_LABEL[r.grade] ?? r.grade}），` +
      `五维分与指标环比已附（数据 T+1）。`;
  } else {
    const dist = `绿 ${grades.GREEN} / 黄 ${grades.YELLOW} / 红 ${grades.RED} / 数据不足 ${grades.UNKNOWN}`;
    summary =
      `共 ${rows.length} 家门店（${dataDate}）：${dist}` +
      (avg != null ? `，平均健康分 ${avg}` : '') +
      (shown < rows.length
        ? `；已附最需关注的 ${shown} 家（健康分从低到高），查特定门店请提供其 storeExternalId`
        : '；明细已附（健康分从低到高）') +
      '。';
  }
  if (windowDays > 1) {
    summary += ` 近 ${windowDays} 天逐日趋势见 window 字段${singleStore ? '' : '（多店口径为当日有分门店综合分均值）'}。`;
  }
  return {
    summary,
    ...(shown < rows.length
      ? { hint: `门店较多，仅附健康分最低的 ${shown} 家；全量分档分布见 summary` }
      : {}),
  };
}
