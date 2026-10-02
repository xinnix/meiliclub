/** 工具输出共享助手：金额元分双给、时间 preset 解析 */

/** 分 → 元字符串（两位小数），避免 LLM 做算术 */
export function fmtYuan(fen: number): string {
  return (fen / 100).toFixed(2);
}

/** 金额字段双给：{ xxFen: 原值, xxYuan: 'x.xx' } 的约定辅助 */
export function money(fen: number): { fen: number; yuan: string } {
  return { fen, yuan: fmtYuan(fen) };
}

export type TimePreset = 'today' | '7d' | '30d' | '90d';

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

/** 手机号尾号遮蔽（数据面最小化，合规） */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  return phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2');
}

/** 列表 limit 收敛到 [1, 20] */
export function clampLimit(limit: number | undefined, fallback = 10): number {
  return Math.min(20, Math.max(1, limit ?? fallback));
}
