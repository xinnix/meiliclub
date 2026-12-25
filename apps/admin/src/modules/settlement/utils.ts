import dayjs from 'dayjs';
import {
  PROFIT_SHARING_RATE_MAX_BPS,
  validateRuleRates,
  type ProfitSharingPayeeType,
  type ProfitSharingRuleRates,
} from '@meiliclub/shared';

/** 分账管理页面纯函数工具：金额（分→元）、比例（bps↔%）、时间、CSV、错误提取 */

export const fmtYuan = (fen?: number | null): string => {
  if (fen == null) return '—';
  const sign = fen < 0 ? '-' : '';
  return `${sign}¥${(Math.abs(fen) / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

/** CSV 用：纯数字元（无千分位、无货币符号），两位小数 */
export const fmtYuanPlain = (fen?: number | null): string =>
  fen == null ? '' : (fen / 100).toFixed(2);

export const fmtTime = (v?: string | Date | null): string => {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', { hour12: false });
};

export const fmtDate = (v?: string | Date | null): string => {
  if (!v) return '—';
  const d = dayjs(v);
  return d.isValid() ? d.format('YYYY-MM-DD') : '—';
};

/** bps → 百分比展示（1250 → "12.5%"；1000 → "10%"） */
export const bpsToPercent = (bps?: number | null): string => {
  if (bps == null) return '—';
  return `${Number((bps / 100).toFixed(2))}%`;
};

/** bps → 百分比输入框数值（1250 → 12.5） */
export const bpsToPercentNumber = (bps: number): number => Number((bps / 100).toFixed(2));

/** 百分比输入换算 bps（12.5 → 1250），四舍五入取整 */
export const percentToBps = (percent: number): number => Math.round(percent * 100);

/** 校验规则比例输入（%）：返回错误文案或 null；上限取 capBps 与单条硬上限 50% 较小值 */
export const validateRuleRatePercent = (
  percent: number | null | undefined,
  capBps: number,
): string | null => {
  if (percent == null || Number.isNaN(percent)) return '请输入分账比例';
  if (percent < 0) return '比例不能小于 0';
  const bps = percentToBps(percent);
  const limit = Math.min(capBps, PROFIT_SHARING_RATE_MAX_BPS);
  if (bps > limit) return `分账比例 ${bps} bps 超过上限 ${limit} bps`;
  return null;
};

/** 规则多级比例输入（%，可为空=0） */
export interface RuleRatesPercent {
  dealer?: number | null;
  store?: number | null;
  beautician?: number | null;
  brand?: number | null;
}

/**
 * 校验一条规则的其余三方比例（%），与后端/算账引擎共用 @meiliclub/shared 的 validateRuleRates 口径：
 * 收款方列（BRAND → 品牌列 / STORE → 门店列）不参与校验；
 * 其余各列 0–min(cap, 50%) 且非余款方合计 ≤ capBps。
 */
export const validateRuleRatesPercent = (
  payeeType: ProfitSharingPayeeType,
  rates: RuleRatesPercent,
  capBps: number,
): string | null => {
  const payee: ProfitSharingPayeeType = payeeType === 'STORE' ? 'STORE' : 'BRAND';
  const fields: Array<{
    percentKey: keyof RuleRatesPercent;
    bpsKey: keyof ProfitSharingRuleRates;
    label: string;
  }> = [
    { percentKey: 'dealer', bpsKey: 'dealerRateBps', label: '经销商' },
    { percentKey: 'store', bpsKey: 'storeRateBps', label: '门店' },
    { percentKey: 'beautician', bpsKey: 'beauticianRateBps', label: '美容师' },
    { percentKey: 'brand', bpsKey: 'brandRateBps', label: '品牌' },
  ];
  const ownPercentKey: keyof RuleRatesPercent = payee === 'STORE' ? 'store' : 'brand';
  const bpsRates: ProfitSharingRuleRates = {
    dealerRateBps: 0,
    storeRateBps: 0,
    beauticianRateBps: 0,
    brandRateBps: 0,
  };
  for (const { percentKey, bpsKey, label } of fields) {
    if (percentKey === ownPercentKey) continue;
    const percent = rates[percentKey] ?? 0;
    if (Number.isNaN(percent)) return `请输入${label}分账比例`;
    if (percent < 0) return `${label}比例不能小于 0`;
    bpsRates[bpsKey] = percentToBps(percent);
  }
  return validateRuleRates(payee, bpsRates, capBps)?.message ?? null;
};

/** 由收款子商户号推导收款方式：为空或等于品牌主商户号 → 品牌收款，否则门店收款 */
export const resolvePayeeType = (
  payeeSubMchid?: string | null,
  brandMchid?: string | null,
): 'BRAND' | 'STORE' => (payeeSubMchid && payeeSubMchid !== brandMchid ? 'STORE' : 'BRAND');

/** 展示用收款方商户号：payeeSubMchid 为空时回落品牌主商户号 */
export const resolvePayeeSubMchid = (
  payeeSubMchid?: string | null,
  brandMchid?: string | null,
): { mchid: string; isBrandFallback: boolean } => {
  if (payeeSubMchid) return { mchid: payeeSubMchid, isBrandFallback: false };
  return { mchid: brandMchid || '—', isBrandFallback: true };
};

/** CSV 字段转义：含逗号/引号/换行时用双引号包裹并转义引号 */
export const csvEscape = (value: unknown): string => {
  if (value == null) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** 生成 CSV 文本（UTF-8 BOM + 中文表头兼容 Excel，CRLF 换行） */
export const buildCsv = (headers: string[], rows: unknown[][]): string => {
  const lines = [headers, ...rows].map((row) => row.map(csvEscape).join(','));
  return `${String.fromCharCode(0xfeff)}${lines.join('\r\n')}`;
};

/** 客户端触发 CSV 下载 */
export const downloadCsv = (filename: string, headers: string[], rows: unknown[][]): void => {
  const blob = new Blob([buildCsv(headers, rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

/** 导出文件名时间戳：YYYYMMDD-HHmm */
export const exportStamp = (now: Date = new Date()): string => dayjs(now).format('YYYYMMDD-HHmm');

/** sha256 简短展示（前 8 + 后 6，超长才截断）；完整值由 copyable 复制 */
export const shortSha256 = (hash?: string | null): string => {
  if (!hash) return '—';
  return hash.length <= 18 ? hash : `${hash.slice(0, 8)}…${hash.slice(-6)}`;
};

/** 从 tRPC / 普通 Error 提取可读错误信息（后端校验文案原样展示） */
export const extractErrorMessage = (e: unknown, fallback: string): string => {
  const err = e as { message?: string; data?: { message?: string } } | null | undefined;
  return err?.message || err?.data?.message || fallback;
};
