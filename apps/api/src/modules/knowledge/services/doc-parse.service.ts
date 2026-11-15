import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';

/**
 * F5.1 知识文档导入 · 解析层（纯函数，无外部服务依赖，可单测）
 *
 * 职责：buffer + mimeType → 归一化文本 → 分段（带上下文前缀）。
 * 质量启发式拒判在解析出口统一把关（扫描件/图片型 PDF 无文本层 → 有效占比过低）。
 *
 * Spike 结论（2026-11-15，真实中文 PDF 实测）：
 * - `require('pdfjs-dist/legacy/build/pdf.mjs')` 在 CJS 直接可用（Node 22 require(esm)）
 * - 中文文本层有效字符占比 0.90-0.95；页边界清晰
 * - 设计工具导出的 PDF 存在字符间空白伪影（「罗 丽 芬」）→ 归一化做 CJK 间空白压缩
 * - 部首区字符伪影（⼀ U+2F00）→ NFKC 归一化
 */

/** 解析拒判错误（带面向 admin 的可读文案） */
export class DocParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocParseError';
  }
}

export interface DocSegment {
  index: number;
  /** 段上下文前缀（Word 标题路径 / Excel sheet 名 / PDF 页码范围），提炼时帮助生成有区分度的 title */
  label: string;
  text: string;
}

export interface ParseSegmentResult {
  segments: DocSegment[];
  /** 拼装后的完整解析文本（落库 parsedText，重试免重解析 + admin 排障） */
  parsedText: string;
  truncated: boolean;
}

/** 段长目标（方案 §6：目标 ≤3500 字） */
const SEGMENT_TARGET_CHARS = 3500;
/** 质量启发式阈值：有效字符占比低于此值拒判（扫描件/字体不支持） */
const MIN_VALID_RATIO = 0.3;
/** 质量启发式阈值：全文有效字符绝对数低于此值拒判 */
const MIN_VALID_CHARS = 50;

// CJK 汉字 + CJK 标点 + 全角形式（用于空白压缩与有效占比判定）
const CJK_RE = /[一-鿿㐀-䶿　-〿＀-￯]/;
const VALID_CHAR_RE = /[一-鿿㐀-䶿　-〿＀-￯ a-zA-Z0-9.,;:!?()\-'"“”‘’·、，。：；！？（）—…%℃]/;

/** pdfjs-dist legacy build 惰性加载（CJS require(esm)；失败回落 dynamic import 兜底） */
type PdfjsModule = {
  getDocument: (src: { data: Uint8Array; useSystemFonts?: boolean }) => {
    promise: Promise<{
      numPages: number;
      getPage: (
        n: number,
      ) => Promise<{
        getTextContent: () => Promise<{ items: Array<{ str?: string; hasEOL?: boolean }> }>;
      }>;
      destroy: () => Promise<void>;
    }>;
  };
};

let pdfjsModule: PdfjsModule | null = null;
async function loadPdfjs(): Promise<PdfjsModule> {
  if (pdfjsModule) return pdfjsModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    pdfjsModule = require('pdfjs-dist/legacy/build/pdf.mjs') as PdfjsModule;
  } catch {
    pdfjsModule = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfjsModule;
  }
  return pdfjsModule;
}

@Injectable()
export class DocParseService {
  /**
   * 解析 + 分段统一入口。任何解析失败抛 DocParseError（含可读文案），
   * 调用方落 parseError 并置 FAILED。
   */
  async parseAndSegment(
    buffer: Buffer,
    mimeType: string,
    maxSegments: number,
  ): Promise<ParseSegmentResult> {
    const rawText = await this.extractRawText(buffer, mimeType);
    const text = this.normalizeText(rawText);
    this.assertQuality(text);

    const { segments, truncated } = this.segment(text, maxSegments);
    return { segments, parsedText: text, truncated };
  }

  /** 按类型分派抽取原始文本 */
  async extractRawText(buffer: Buffer, mimeType: string): Promise<string> {
    switch (mimeType) {
      case 'application/pdf':
        return this.parsePdf(buffer);
      case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
        return this.parseDocx(buffer);
      case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
        return this.parseXlsx(buffer);
      case 'text/markdown':
      case 'text/plain':
        return buffer.toString('utf-8');
      default:
        throw new DocParseError(`不支持的文档类型: ${mimeType}`);
    }
  }

  /** PDF：逐页 getTextContent，页标记作分段边界 */
  private async parsePdf(buffer: Buffer): Promise<string> {
    try {
      const pdfjs = await loadPdfjs();
      const data = new Uint8Array(buffer);
      const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;
      const pages: string[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const tc = await page.getTextContent();
        const pageText = tc.items.map((it) => (it.str ?? '') + (it.hasEOL ? '\n' : '')).join('');
        pages.push(`[[第${i}页]]\n${pageText}`);
      }
      await doc.destroy();
      return pages.join('\n');
    } catch (err) {
      if (err instanceof DocParseError) throw err;
      throw new DocParseError(`PDF 解析失败: ${errMsg(err)}`);
    }
  }

  /** DOCX：mammoth 转 HTML，h1-h3 标记作分节边界（保留标题路径语义交给分段层） */
  private async parseDocx(buffer: Buffer): Promise<string> {
    try {
      const mammoth = await import('mammoth');
      const { value } = await mammoth.convertToHtml({ buffer });
      // 块级标签换行 + 标题行标记（分节边界）；其余标签剥除
      return value
        .replace(/<h([1-6])>([\s\S]*?)<\/h\1>/gi, (_m, _lvl, body) => `\n## ${stripTags(body)}\n`)
        .replace(/<(p|li|tr|div)[\s>]/gi, '\n<$1 ')
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
    } catch (err) {
      throw new DocParseError(`Word 解析失败: ${errMsg(err)}`);
    }
  }

  /** XLSX：每 sheet 独立 → markdown 表格；合并单元格取主值（exceljs values 网格 null 兜底） */
  private async parseXlsx(buffer: Buffer): Promise<string> {
    try {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
      const sheets: string[] = [];
      workbook.eachSheet((sheet) => {
        const rows: string[][] = [];
        sheet.eachRow((row) => {
          rows.push(
            Array.isArray(row.values)
              ? (row.values as unknown[]).slice(1).map((v) => cellToString(v))
              : [],
          );
        });
        if (rows.every((r) => r.every((c) => c === ''))) return; // 空 sheet 跳过
        sheets.push(renderMarkdownSheet(sheet.name, rows));
      });
      if (sheets.length === 0) throw new DocParseError('表格无有效数据行');
      return sheets.join('\n\n');
    } catch (err) {
      if (err instanceof DocParseError) throw err;
      throw new DocParseError(`Excel 解析失败: ${errMsg(err)}`);
    }
  }

  /**
   * 归一化：NFKC（部首区字符伪影 ⼀→一）+ CJK 间空白压缩（设计工具字距伪影）
   * + 行尾空白清理。Latin 词间空格保留（真实语义）。
   */
  normalizeText(input: string): string {
    const nfkc = input.normalize('NFKC');
    // CJK（含全角标点）之间的连续空白压为单空格，再压为空连接（「罗 丽 芬」→「罗丽芬」）
    return nfkc
      .replace(new RegExp(`(${CJK_RE.source})[ \\t\\u00a0]+(?=${CJK_RE.source})`, 'g'), '$1')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /** 质量启发式：有效字符占比 / 绝对数双阈值拒判（扫描件、字体不支持） */
  assertQuality(text: string): void {
    let valid = 0;
    for (const ch of text) if (VALID_CHAR_RE.test(ch)) valid++;
    if (valid < MIN_VALID_CHARS || valid / Math.max(text.length, 1) < MIN_VALID_RATIO) {
      throw new DocParseError(
        '未提取到有效文本层，疑似扫描件或字体不支持。请将文档转存为可复制文字的 PDF/Word 格式后重试',
      );
    }
  }

  /**
   * 分段（方案 §6）：分节单位（## 标记 / 页标记 [[第N页]]）相邻合并至 ≤SEGMENT_TARGET_CHARS；
   * 超长单节按空行段落边界切，无边界按句号切；带 label 前缀；超 maxSegments 截断。
   */
  segment(text: string, maxSegments: number): { segments: DocSegment[]; truncated: boolean } {
    const sections = splitIntoSections(text);
    const segments: DocSegment[] = [];
    let truncated = false;

    for (const sec of sections) {
      for (const piece of splitLongSection(sec.text, SEGMENT_TARGET_CHARS)) {
        if (segments.length >= maxSegments) {
          truncated = true;
          return { segments, truncated };
        }
        segments.push({
          index: segments.length,
          label: sec.label ? sec.label : piece.label,
          text: piece.text,
        });
      }
    }
    return { segments, truncated };
  }
}

// ============ 纯函数（导出供单测） ============

/** 统一的 catch err 文案提取 */
function errMsg(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, '').trim();
}

function cellToString(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && v !== null) {
    const obj = v as Record<string, unknown>;
    // exceljs 富文本/公式/超链接单元格取 text 字段兜底
    if (typeof obj.text === 'string') return obj.text;
    if (obj.result !== undefined) return String(obj.result);
    if (obj.richText && Array.isArray(obj.richText)) {
      return (obj.richText as Array<{ text?: string }>).map((r) => r.text ?? '').join('');
    }
    if (obj instanceof Date) return obj.toISOString().slice(0, 10);
    return String(v);
  }
  return String(v);
}

/** sheet → markdown 表格文本（首非空行作表头；分隔行 + 数据行） */
function renderMarkdownSheet(name: string, rows: string[][]): string {
  const nonEmpty = rows.filter((r) => r.some((c) => c !== ''));
  if (nonEmpty.length === 0) return '';
  const width = Math.max(...nonEmpty.map((r) => r.length));
  const pad = (r: string[]) => {
    const cells = [...r, ...Array(Math.max(0, width - r.length)).fill('')];
    return `| ${cells.map((c) => c.replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`;
  };
  const header = nonEmpty[0];
  const lines = [
    `## Sheet: ${name}`,
    pad(header),
    `| ${Array(width).fill('---').join(' | ')} |`,
    ...nonEmpty.slice(1).map(pad),
  ];
  return lines.join('\n');
}

/** 切分节单位：## 标记（Word 标题/Excel sheet）/ [[第N页]] 页标记为界 */
export function splitIntoSections(text: string): Array<{ label: string; text: string }> {
  const lines = text.split('\n');
  const sections: Array<{ label: string; text: string }> = [];
  let currentLabel = '';
  let currentLines: string[] = [];

  const isBoundary = (line: string): string | null => {
    const pageM = line.match(/^\[\[第(\d+)页\]\]$/);
    if (pageM) return `第${pageM[1]}页`;
    const hM = line.match(/^##\s+(.+)$/);
    if (hM) return hM[1].trim();
    return null;
  };

  const flush = () => {
    const body = currentLines.join('\n').trim();
    if (body) sections.push({ label: currentLabel, text: body });
    currentLines = [];
  };

  for (const line of lines) {
    const boundary = isBoundary(line.trim());
    if (boundary) {
      flush();
      currentLabel = boundary;
    } else {
      currentLines.push(line);
    }
  }
  flush();
  return sections;
}

/**
 * 超长节切分：优先空行段落边界，退化按句号（。！？；）切，
 * 每片附页码/sheet 上下文（text 内残留的 [[第N页]] / ## Sheet 标记即上下文）。
 */
export function splitLongSection(
  text: string,
  targetChars: number,
): Array<{ label: string; text: string }> {
  if (text.length <= targetChars) return [{ label: '', text }];

  const paragraphs = text.split(/\n{2,}/);
  if (paragraphs.length > 1) {
    const pieces: string[] = [];
    let buf = '';
    for (const p of paragraphs) {
      if (buf && (buf + '\n\n' + p).length > targetChars) {
        pieces.push(buf);
        buf = p;
      } else {
        buf = buf ? `${buf}\n\n${p}` : p;
      }
    }
    if (buf) pieces.push(buf);
    return pieces.map((t) => ({ label: '', text: t }));
  }

  // 无空行边界：按句切
  const sentences = text.split(/(?<=[。！？；])/);
  const pieces: string[] = [];
  let buf = '';
  for (const s of sentences) {
    if (buf && (buf + s).length > targetChars) {
      pieces.push(buf);
      buf = s;
    } else {
      buf += s;
    }
  }
  if (buf) pieces.push(buf);
  return pieces.map((t) => ({ label: '', text: t }));
}
