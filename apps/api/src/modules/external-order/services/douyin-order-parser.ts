import ExcelJS from 'exceljs';

/** 抖店导出 Excel 单行解析结果（商品维度一行一 SKU） */
export interface ParsedDouyinRow {
  rowNumber: number; // Excel 中的行号（1-based，含表头偏移）
  externalOrderNo: string; // 行级单号（子订单编号优先，订单维度导出时=父单号）
  parentOrderNo: string; // 父订单号（用户在抖音 App 复制的单号，核销匹配键）
  buyerPhone?: string;
  phoneMasked: boolean;
  buyerNickname?: string;
  skuCode?: string;
  skuName?: string;
  quantity: number;
  paidAmountFen: number;
  orderedAt?: Date;
  statusText?: string;
  raw: Record<string, string>; // 关键列快照（排障用）
}

export interface DouyinParseResult {
  rows: ParsedDouyinRow[];
  failed: { row: number; reason: string }[]; // 单行解析失败（跳过该行）
  fatal?: string; // 整文件不可导入（缺关键列/超行数/无法读取）
}

/** 数据行上限（防大文件打爆内存） */
const MAX_ROWS = 5000;

/**
 * 列候选（按优先级，归一化后先精确匹配再 contains 匹配）。
 * 抖店导出兼容两种维度：商品维度（含子订单编号列）、订单维度（仅订单编号列）。
 */
const COLUMN_DEFS = {
  itemOrderNo: { label: '子订单编号', candidates: ['子订单编号', '子订单号', 'sku订单编号'] },
  parentOrderNo: {
    label: '订单编号',
    candidates: ['订单编号', '主订单编号', '订单号', '订单id', 'order_id'],
  },
  phone: {
    label: '手机号',
    candidates: ['收件人手机号', '买家手机号', '收货人手机', '手机号', '电话', 'phone'],
  },
  nickname: {
    label: '买家昵称',
    candidates: ['买家昵称', '收件人姓名', '收件人', '收货人', '买家', 'nick_name'],
  },
  skuCode: { label: '商品编号', candidates: ['商品编号', 'sku编号', 'sku_id', '商品id'] },
  skuName: {
    label: '商品名称',
    candidates: ['选购商品', '商品名称', '宝贝标题', '商品标题', 'sku名称'],
  },
  quantity: { label: '数量', candidates: ['数量', '购买数量', '商品数量', '件数'] },
  paidAmount: {
    label: '实付金额',
    candidates: [
      '实付金额',
      '实收金额',
      '支付金额',
      '订单应付金额',
      '买家实付金额',
      '付款金额',
      '实付',
    ],
  },
  orderedAt: {
    label: '时间',
    candidates: ['付款时间', '支付完成时间', '订单提交时间', '下单时间', '创建时间'],
  },
  status: { label: '订单状态', candidates: ['订单状态', '状态'] },
} as const;

type ColumnKey = keyof typeof COLUMN_DEFS;

/** 表头归一化：去 BOM/空白/括号段（「实付金额（元）」→「实付金额」）、小写 */
function normalizeHeader(s: string): string {
  return s
    .replace(/^﻿/, '')
    .replace(/[\s　]+/g, '')
    .replace(/([（(]).*?([)）])/g, '')
    .toLowerCase();
}

/** exceljs 单元格取纯文本（兼容 richText/hyperlink/formula/Date） */
function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((t) => t.text).join('');
    }
    if ('text' in value && typeof value.text === 'string') return value.text;
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
    return String(value);
  }
  return String(value);
}

/** 金额文本 → 分（容错 ¥/逗号/空白） */
function parseAmountToFen(text: string): number | null {
  const cleaned = text.replace(/[¥￥,，\s]/g, '');
  if (!cleaned) return null;
  const n = Number.parseFloat(cleaned);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

/** 数量文本 → 正整数（默认 1） */
function parseQuantity(text: string): number {
  const n = Number.parseInt(text, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 999) : 1;
}

/** 时间文本 → Date。
 * 抖店导出时间为北京时间字符串（无时区标记），显式按 +08:00 解析，
 * 不依赖运行环境本地时区（UTC 容器/CI 按本地解析会偏移 8 小时） */
function parseDateTime(text: string, rawValue: ExcelJS.CellValue): Date | undefined {
  if (rawValue instanceof Date && !Number.isNaN(rawValue.getTime())) return rawValue;
  if (!text.trim()) return undefined;
  const trimmed = text.trim();
  const m = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (m) {
    const [, y, mo, d, h, mi, s] = m;
    const pad = (v: string) => v.padStart(2, '0');
    const parsed = new Date(`${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${mi}:${pad(s ?? '00')}+08:00`);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  const d = new Date(trimmed.replace(/-/g, '/'));
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** 子订单号截取父单号兜底（「123...9-1-2」→「123...9」） */
function parentNoFromItemNo(itemNo: string): string | null {
  const idx = itemNo.indexOf('-');
  if (idx <= 0) return null;
  const head = itemNo.slice(0, idx).trim();
  return /^\d{6,}$/.test(head) ? head : null;
}

/**
 * 解析抖店后台导出的订单 Excel（.xlsx）。
 * 纯函数无 DI：service 层负责过滤状态行与落库。
 */
export async function parseDouyinOrders(buffer: Buffer): Promise<DouyinParseResult> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    return { rows: [], failed: [], fatal: '无法读取文件，请上传抖店后台导出的 .xlsx 订单报表' };
  }

  const sheet = workbook.worksheets[0];
  if (!sheet) return { rows: [], failed: [], fatal: '文件中没有工作表' };

  // 表头行 → 列映射
  const headerRow = sheet.getRow(1);
  const colBy: Partial<Record<ColumnKey, number>> = {};
  const normalizedHeaders: { col: number; text: string }[] = [];
  headerRow.eachCell({ includeEmpty: false }, (cell, col) => {
    const text = normalizeHeader(cellText(cell.value));
    if (text) normalizedHeaders.push({ col, text });
  });

  const matchColumn = (candidates: readonly string[]): number | undefined => {
    for (const cand of candidates) {
      const target = normalizeHeader(cand);
      const exact = normalizedHeaders.find((h) => h.text === target);
      if (exact) return exact.col;
    }
    for (const cand of candidates) {
      const target = normalizeHeader(cand);
      const partials = normalizedHeaders.filter((h) => h.text.includes(target));
      if (partials.length) {
        // 多个包含命中时取最短表头（与候选最接近），避免误命中
        // 「福袋采购订单商品名称」这类长前缀派生列
        return partials.reduce((a, b) => (b.text.length < a.text.length ? b : a)).col;
      }
    }
    return undefined;
  };

  for (const key of Object.keys(COLUMN_DEFS) as ColumnKey[]) {
    const col = matchColumn(COLUMN_DEFS[key].candidates);
    if (col != null) colBy[key] = col;
  }

  // 关键列校验：父单号必缺；行单号 = 子单号列或父单号列至少其一
  if (colBy.parentOrderNo == null && colBy.itemOrderNo == null) {
    return {
      rows: [],
      failed: [],
      fatal: `缺少「${COLUMN_DEFS.parentOrderNo.label}」列，请确认导出的是抖店订单报表`,
    };
  }
  if (colBy.paidAmount == null) {
    return {
      rows: [],
      failed: [],
      fatal: `缺少「${COLUMN_DEFS.paidAmount.label}」列，请确认导出包含金额字段`,
    };
  }

  const rows: ParsedDouyinRow[] = [];
  const failed: { row: number; reason: string }[] = [];

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return; // 表头
    if (rows.length >= MAX_ROWS) return;

    const get = (key: ColumnKey): { text: string; raw: ExcelJS.CellValue } => {
      const col = colBy[key];
      if (col == null) return { text: '', raw: null };
      const cell = row.getCell(col);
      return { text: cellText(cell.value).trim(), raw: cell.value };
    };

    const itemNoText = get('itemOrderNo').text;
    const parentNoText = get('parentOrderNo').text;
    const externalOrderNo = itemNoText || parentNoText;
    const parentOrderNo = parentNoText || parentNoFromItemNo(itemNoText) || '';

    const amountText = get('paidAmount').text;
    const paidAmountFen = parseAmountToFen(amountText);

    if (!externalOrderNo) {
      failed.push({ row: rowNumber, reason: '缺少订单编号' });
      return;
    }
    if (!parentOrderNo) {
      failed.push({
        row: rowNumber,
        reason: `无法确定父订单编号（子订单编号 ${externalOrderNo} 格式异常）`,
      });
      return;
    }
    if (paidAmountFen == null) {
      failed.push({ row: rowNumber, reason: `实付金额「${amountText}」无法解析` });
      return;
    }

    const phone = get('phone').text || undefined;
    const raw: Record<string, string> = {};
    for (const key of Object.keys(COLUMN_DEFS) as ColumnKey[]) {
      const col = colBy[key];
      if (col != null) raw[COLUMN_DEFS[key].label] = get(key).text;
    }

    rows.push({
      rowNumber,
      externalOrderNo,
      parentOrderNo,
      buyerPhone: phone,
      phoneMasked: Boolean(phone?.includes('*')),
      buyerNickname: get('nickname').text || undefined,
      skuCode: get('skuCode').text || undefined,
      skuName: get('skuName').text || undefined,
      quantity: parseQuantity(get('quantity').text),
      paidAmountFen,
      orderedAt: parseDateTime(get('orderedAt').text, get('orderedAt').raw),
      statusText: get('status').text || undefined,
      raw,
    });
  });

  // 防御：无子订单编号列（订单/联盟维度导出）且同父单多行（多商品）时，
  // 行键合成序号后缀保证唯一（第 1 行保留纯订单号，原始列值已在 raw 留档）
  if (colBy.itemOrderNo == null) {
    const seen = new Map<string, number>();
    for (const row of rows) {
      const n = (seen.get(row.parentOrderNo) ?? 0) + 1;
      seen.set(row.parentOrderNo, n);
      if (n > 1) row.externalOrderNo = `${row.parentOrderNo}-${n}`;
    }
  }

  if (rows.length >= MAX_ROWS) {
    return { rows: [], failed: [], fatal: `单次导入最多 ${MAX_ROWS} 行，请分批导出` };
  }

  return { rows, failed };
}
