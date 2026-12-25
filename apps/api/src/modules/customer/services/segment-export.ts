/** 分群成员 CSV 导出（纯函数，供服务层与单测共用；不依赖 DB） */

export interface SegmentExportRow {
  contactId: string;
  mergeStatus: 'MERGED' | 'CONTACT_ONLY';
  nickname: string | null;
  gender: number;
  phone: string | null;
  ownerName: string | null;
  tags: unknown;
  externalUserId: string | null;
  userId: string | null;
  intentLevel: string;
  paidTotalFen: number | null;
  pointsBalance: number | null;
  lastActiveAt: Date | string | null;
  createdAt: Date | string | null;
}

const GENDER_TEXT: Record<number, string> = { 0: '未知', 1: '男', 2: '女' };

function tagNames(tags: unknown): string {
  if (!Array.isArray(tags)) return '';
  const names = tags
    .map((t) => (t && typeof t === 'object' && 'name' in t ? (t as { name?: unknown }).name : null))
    .filter((n): n is string => typeof n === 'string' && n.length > 0);
  return [...new Set(names)].join('、');
}

function dateText(value: Date | string | null): string {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

/** CSV 单元格转义：双引号包裹 + 引号翻倍；防公式注入（= + - @ 开头前缀单引号） */
export function csvCell(
  raw: string | number | null | undefined,
  opts?: { formulaGuard?: boolean },
): string {
  if (raw === null || raw === undefined) return '';
  let text = String(raw);
  const guard = opts?.formulaGuard !== false;
  if (guard && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** 成员行 → UTF-8 BOM CSV（Excel 中文兼容；列顺序固定） */
export function buildSegmentCsv(rows: SegmentExportRow[]): string {
  const header = [
    '客户ID',
    '归并状态',
    '昵称',
    '性别',
    '手机号',
    '归属销售',
    '标签',
    '企微external_userid',
    '小程序userId',
    '意向度',
    '累计消费(元)',
    '积分余额',
    '最近活跃',
    '建档时间',
  ];
  const lines = [header.map((h) => csvCell(h)).join(',')];
  for (const r of rows) {
    lines.push(
      [
        csvCell(r.contactId),
        csvCell(r.mergeStatus),
        csvCell(r.nickname),
        csvCell(GENDER_TEXT[r.gender] ?? '未知'),
        csvCell(r.phone),
        csvCell(r.ownerName),
        csvCell(tagNames(r.tags)),
        csvCell(r.externalUserId),
        csvCell(r.userId),
        csvCell(r.intentLevel),
        csvCell(r.paidTotalFen == null ? '' : (r.paidTotalFen / 100).toFixed(2), {
          formulaGuard: false,
        }),
        csvCell(r.pointsBalance == null ? '' : r.pointsBalance, { formulaGuard: false }),
        csvCell(dateText(r.lastActiveAt)),
        csvCell(dateText(r.createdAt)),
      ].join(','),
    );
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** 导出文件名：去掉文件系统非法字符，保留中文 */
export function sanitizeExportFilename(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\r\n]/g, '_')
    .trim()
    .slice(0, 60);
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(
    d.getDate(),
  ).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(
    2,
    '0',
  )}`;
  return `${cleaned || '分群成员'}-${stamp}.csv`;
}
