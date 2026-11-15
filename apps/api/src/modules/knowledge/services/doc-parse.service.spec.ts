import { Buffer } from 'node:buffer';
import ExcelJS from 'exceljs';
import { describe, expect, it, beforeEach } from 'vitest';
import {
  DocParseError,
  DocParseService,
  splitIntoSections,
  splitLongSection,
} from './doc-parse.service';

describe('DocParseService', () => {
  let service: DocParseService;

  beforeEach(() => {
    service = new DocParseService();
  });

  describe('normalizeText', () => {
    it('压缩 CJK 字符间的空白伪影（设计工具字距）', () => {
      expect(service.normalizeText('罗 丽 芬 如 故')).toBe('罗丽芬如故');
    });

    it('保留 Latin 词间空格与非 CJK 间距', () => {
      expect(service.normalizeText('hello world Remo')).toBe('hello world Remo');
    });

    it('NFKC 归一部首区字符伪影（⼀ → 一）', () => {
      expect(service.normalizeText('⼀个客户的旅程')).toBe('一个客户的旅程');
    });

    it('压缩 3+ 连续换行', () => {
      expect(service.normalizeText('a\n\n\n\nb')).toBe('a\n\nb');
    });
  });

  describe('assertQuality', () => {
    it('正常中文文本通过', () => {
      // >50 有效字符（MIN_VALID_CHARS 阈值）
      service.assertQuality(
        '这是一段正常的中文知识文档内容，用于客服回答客户咨询。它包含产品介绍、成分说明与使用方法的完整段落，足够形成有效知识。',
      );
    });

    it('乱码文本（低有效占比）拒判', () => {
      const garbage = Array.from({ length: 200 }, (_, i) =>
        String.fromCharCode(0xe000 + (i % 100)),
      ).join('');
      expect(() => service.assertQuality(garbage)).toThrow(DocParseError);
    });

    it('过短文本拒判', () => {
      expect(() => service.assertQuality('ab')).toThrow(DocParseError);
    });
  });

  describe('splitIntoSections', () => {
    it('按 ## 标记与 [[第N页]] 页标记切节并带 label', () => {
      const text = [
        '[[第1页]]',
        '首页内容',
        '[[第2页]]',
        '第二页内容',
        '## Sheet: 价格表',
        '表格内容',
      ].join('\n');
      const sections = splitIntoSections(text);
      expect(sections).toEqual([
        { label: '第1页', text: '首页内容' },
        { label: '第2页', text: '第二页内容' },
        { label: 'Sheet: 价格表', text: '表格内容' },
      ]);
    });

    it('无边界标记归为单节（label 空）', () => {
      const sections = splitIntoSections('纯文本一段\n两行');
      expect(sections).toEqual([{ label: '', text: '纯文本一段\n两行' }]);
    });
  });

  describe('splitLongSection', () => {
    it('短节不切', () => {
      expect(splitLongSection('短内容', 100)).toEqual([{ label: '', text: '短内容' }]);
    });

    it('超长节按空行段落边界切，每片不超目标', () => {
      const p = '段落内容'.repeat(30); // 120 字
      const text = Array.from({ length: 40 }, () => p).join('\n\n'); // ~4900 字
      const pieces = splitLongSection(text, 1000);
      expect(pieces.length).toBeGreaterThan(1);
      for (const piece of pieces) expect(piece.text.length).toBeLessThanOrEqual(1300);
    });

    it('无空行边界按句号切', () => {
      const text = Array.from({ length: 60 }, (_, i) => `这是第${i}句话。`).join('');
      const pieces = splitLongSection(text, 100);
      expect(pieces.length).toBeGreaterThan(1);
      for (const piece of pieces) expect(piece.text.endsWith('。')).toBe(true);
    });
  });

  describe('parseAndSegment (xlsx)', () => {
    it('解析多 sheet xlsx 为 markdown 表格并分段', async () => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('产品价格');
      ws.addRow(['产品名', '规格', '价格']);
      ws.addRow(['精华液', '30ml', '¥199']);
      ws.addRow(['面霜', '50g', '¥259']);
      const ws2 = wb.addWorksheet('成分说明');
      ws2.addRow(['成分', '含量']);
      ws2.addRow(['玻尿酸', '2%']);
      const buf = Buffer.from(await wb.xlsx.writeBuffer());

      const result = await service.parseAndSegment(
        buf,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        40,
      );
      expect(result.truncated).toBe(false);
      expect(result.parsedText).toContain('## Sheet: 产品价格');
      expect(result.parsedText).toContain('| 精华液 | 30ml | ¥199 |');
      // 每 sheet 独立成节（label 含 sheet 名）
      const labels = result.segments.map((s) => s.label);
      expect(labels.some((l) => l.includes('产品价格'))).toBe(true);
      expect(labels.some((l) => l.includes('成分说明'))).toBe(true);
    });

    it('空 workbook 拒判', async () => {
      const wb = new ExcelJS.Workbook();
      wb.addWorksheet('空表');
      const buf = Buffer.from(await wb.xlsx.writeBuffer());
      await expect(
        service.parseAndSegment(
          buf,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          40,
        ),
      ).rejects.toThrow(DocParseError);
    });
  });

  describe('parseAndSegment (markdown)', () => {
    it('按 ## 分节，超 maxSegments 截断标记', async () => {
      const md = Array.from(
        { length: 6 },
        (_, i) => `## 产品${i}\n这是产品${i}的详细介绍内容，包含成分与功效说明。`,
      ).join('\n\n');
      const result = await service.parseAndSegment(Buffer.from(md), 'text/markdown', 3);
      expect(result.segments.length).toBe(3);
      expect(result.truncated).toBe(true);
    });

    it('支持的 mime 之外的类型拒判', async () => {
      await expect(
        service.parseAndSegment(Buffer.from('x'), 'application/msword', 40),
      ).rejects.toThrow(DocParseError);
    });
  });

  describe('parseAndSegment (docx)', () => {
    it('h 标记转为分节边界的 HTML 后处理语义', async () => {
      // mammoth convertToHtml 的产物形态（CJS 模块不可 spy，真实 docx 走集成验证）；
      // 此处直接验证 parseDocx 同款后处理链的边界语义
      const html =
        '<h1>退换货政策</h1><p>签收后7天内可退。</p><h2>运费说明</h2><p>非质量问题运费自理。</p>';
      const text = service.normalizeText(
        html
          .replace(/<h([1-6])>([\s\S]*?)<\/h\1>/gi, (_m, _l, b) => `\n## ${b}\n`)
          .replace(/<[^>]+>/g, ''),
      );
      const sections = splitIntoSections(text);
      expect(sections.map((s) => s.label)).toEqual(['退换货政策', '运费说明']);
    });
  });
});
