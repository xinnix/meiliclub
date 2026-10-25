/**
 * 工具输出共享助手：金额元分双给、时间区间解析。
 *
 * 时间口径的单一真理源：**所有区间都归一为本地时区的 [since, until)**。
 * LLM 只表达「想要哪段」（preset 枚举 / 或 YYYY-MM-DD 字符串），
 * 日期边界换算、时区、跨月天数全部在服务端算完 —— 不让模型做算术。
 */

/** 分 → 元字符串（两位小数），避免 LLM 做算术 */
export function fmtYuan(fen: number): string {
  return (fen / 100).toFixed(2);
}

/** 金额字段双给：{ xxFen: 原值, xxYuan: 'x.xx' } 的约定辅助 */
export function money(fen: number): { fen: number; yuan: string } {
  return { fen, yuan: fmtYuan(fen) };
}

export type TimePreset = 'today' | '7d' | '30d' | '90d';

/**
 * 区间描述的两种表达：预设枚举，或自定义起止日期。
 *
 * 自定义日期为 **YYYY-MM-DD 且含首含尾**的闭区间语义（与用户口语「6月1日到6月30日」一致），
 * 服务端内部转换为 [since, until) 半开区间。
 */
export interface CustomRange {
  /** 起始日期 YYYY-MM-DD（含当日 00:00） */
  startDate: string;
  /** 结束日期 YYYY-MM-DD（含当日，内部转次日 00:00 作为 until） */
  endDate: string;
}

/** 时间参数联合：preset 与自定义二选一 */
export type TimeRangeInput = { preset: TimePreset } | CustomRange;

export interface ResolvedRange {
  since: Date;
  until: Date;
  /** 人类可读的区间说明（回给 LLM 用于措辞，避免它自己编时间描述） */
  label: string;
  /** 原始表达（preset 名或 startDate~endDate） */
  expression: string;
}

/** preset → [since, until)：本地时区当日边界，避免 LLM 做时区换算 */
export function resolveRange(preset: TimePreset, now = new Date()): { since: Date; until: Date } {
  const since = new Date(now);
  since.setHours(0, 0, 0, 0);
  const until = new Date(now);
  until.setHours(24, 0, 0, 0);
  if (preset === 'today') return { since, until };
  since.setDate(since.getDate() - (preset === '7d' ? 6 : preset === '30d' ? 29 : 89));
  return { since, until };
}

const PRESET_LABEL: Record<TimePreset, string> = {
  today: '今天',
  '7d': '近 7 天',
  '30d': '近 30 天',
  '90d': '近 90 天（约 3 个月）',
};

/** YYYY-MM-DD 严格校验（含闰年/月份天数），不依赖 Date 的宽松解析 */
export function isIsoDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/**
 * 自定义闭关区间 → 本地时区 [since, until)。
 *
 * 边界规则：
 * - startDate 取当日 00:00（本地时区）
 * - endDate 取**次日** 00:00 作为 until，从而把结束当天整天纳入
 * - 结束早于开始视为非法（调用方应已校验，此处抛错做双保险）
 */
export function resolveCustomRange(range: CustomRange): { since: Date; until: Date } {
  if (!isIsoDate(range.startDate) || !isIsoDate(range.endDate)) {
    throw new Error(`日期格式非法（需 YYYY-MM-DD）: ${range.startDate} ~ ${range.endDate}`);
  }
  const [sy, sm, sd] = range.startDate.split('-').map(Number);
  const [ey, em, ed] = range.endDate.split('-').map(Number);
  const since = new Date(sy, sm - 1, sd, 0, 0, 0, 0);
  // 用 Date 构造器做「次日」运算，自动处理月末/年末进位
  const until = new Date(ey, em - 1, ed + 1, 0, 0, 0, 0);
  if (until.getTime() <= since.getTime()) {
    throw new Error('结束日期不能早于开始日期');
  }
  return { since, until };
}

/**
 * 统一区间解析入口（所有销售类工具都走这里，口径单源）。
 *
 * `now` 可注入便于测试；上限护栏：自定义区间跨度 > 366 天直接拒绝 —
 * 老板问「这两年」时 agent 应改用预设或分次查询，避免一次性扫全库拖垮响应。
 */
export function resolveTimeRange(input: TimeRangeInput, now = new Date()): ResolvedRange {
  if ('preset' in input) {
    const { since, until } = resolveRange(input.preset, now);
    return { since, until, label: PRESET_LABEL[input.preset], expression: input.preset };
  }

  const { since, until } = resolveCustomRange(input);
  const days = Math.round((until.getTime() - since.getTime()) / 86_400_000);
  if (days > 366) {
    throw new Error(`时间跨度 ${days} 天过大，请缩小到 366 天以内（可分次查询）`);
  }
  return {
    since,
    until,
    label: `${input.startDate} 至 ${input.endDate}（共 ${days} 天）`,
    expression: `${input.startDate}~${input.endDate}`,
  };
}

/** 本地时区日期键 YYYY-MM-DD（toISOString 是 UTC，UTC+8 会把桶整体偏移一天） */
export function localDayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`;
}

/**
 * 按自然日切桶（本地时区）。区间任意长度均可，返回覆盖 [since, until) 的日序列。
 * 上限 366 桶（与 resolveTimeRange 护栏对齐）。
 */
export function buildDayBuckets(since: Date, until: Date): Date[] {
  const out: Date[] = [];
  const cur = new Date(since);
  cur.setHours(0, 0, 0, 0);
  while (cur.getTime() < until.getTime() && out.length <= 366) {
    out.push(new Date(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}

/** 手机号尾号遮蔽（数据面最小化，合规） */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  return phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2');
}

/** 列表 limit 收敛到 [1, 20] */
export function clampLimit(limit: number | undefined, fallback = 10): number {
  return Math.min(20, Math.max(1, limit ?? fallback));
}
