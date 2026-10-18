/**
 * 聊天记录宽松行式解析器（纯函数，零依赖，仿 douyin-order-parser 模式）。
 * 支持两种输入：
 * 1. 行式对话：`[可选时间戳] 角色: 内容`（角色别名见 ROLE_ALIASES；连续同角色行合并）
 * 2. CSV 两列表头模式：首行 `customerMsg, servicerReply`（或中文等价表头），每行两列直接成对
 * 无法识别角色的行计入 skipped（不中断），超行数/空内容返回 fatal（整批拒收）。
 */

export interface ChatLogPair {
  customerMsg: string;
  servicerReply: string;
}

export interface ChatLogParseResult {
  pairs: ChatLogPair[];
  turnCount: number; // 解析出的消息块数（连续同角色行合并后）
  skipped: { line: number; reason: string }[]; // 跳过行（上限 500）
  fatal?: string; // 整批不可导入
}

/** 数据行上限（对齐 douyin-order-parser，防大文件打爆内存） */
export const MAX_LINES = 5000;
/** skipped 收集上限（stats 落库时再截 50） */
const MAX_SKIPPED = 500;

/** 角色别名表：小写精确匹配 */
const ROLE_ALIASES: Record<string, 'customer' | 'servicer'> = {
  客户: 'customer',
  顾客: 'customer',
  买家: 'customer',
  用户: 'customer',
  客人: 'customer',
  customer: 'customer',
  guest: 'customer',
  客服: 'servicer',
  销售: 'servicer',
  商家: 'servicer',
  顾问: 'servicer',
  店长: 'servicer',
  我: 'servicer',
  seller: 'servicer',
  service: 'servicer',
};

/**
 * 时间戳前缀（行首）：`[2026-01-01 12:00]` / `2026-01-01 12:00:30` / `01-02 12:00` / `12:00:30` / `2026年1月1日 12:00`
 * 只剥「像时间」的前缀，避免误吞 `[客服]` 这类角色括号。
 */
const TIMESTAMP_PREFIXES = [
  /^\[?\d{4}[-/]\d{1,2}[-/]\d{1,2}[\sT]\d{1,2}:\d{2}(?::\d{2})?\]?\s*/,
  /^\[?\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?\]?\s*/,
  /^\[?\d{4}年\d{1,2}月\d{1,2}日(?:\s*\d{1,2}:\d{2}(?::\d{2})?)?\]?\s*/,
  /^\[?\d{1,2}:\d{2}(?::\d{2})?\]?\s*/,
  /^\[?(?:上午|下午|AM|PM)\s*\d{1,2}:\d{2}(?::\d{2})?\]?\s*/i,
];

function stripTimestampPrefix(line: string): string {
  let out = line;
  for (const re of TIMESTAMP_PREFIXES) {
    const next = out.replace(re, '');
    if (next !== out) return next;
  }
  return out;
}

/** 角色识别：支持 `[客服]:` / `【客服】：` / `客服:` 三种形态 */
function extractRole(line: string): { role: 'customer' | 'servicer'; content: string } | null {
  // 形态一：括号包裹角色（后随可选冒号）
  const bracketed = line.match(/^[[(【]([^\])】]{1,16})[\])】]\s*[:：]?\s*(.*)$/);
  if (bracketed) {
    const role = ROLE_ALIASES[bracketed[1].trim().toLowerCase()];
    if (role) return { role, content: bracketed[2] ?? '' };
    return null; // 括号里不是已知角色 → 交给无括号形态再试一次也无意义，直接未识别
  }
  // 形态二：裸角色名 + 冒号
  const bare = line.match(/^([^:：]{1,16})[:：]\s*(.*)$/);
  if (bare) {
    const role = ROLE_ALIASES[bare[1].trim().toLowerCase()];
    if (role) return { role, content: bare[2] ?? '' };
  }
  return null;
}

/** 单行 CSV 切分（处理双引号包裹字段；宽松：不足两列返回空数组） */
function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',' || ch === '\t') {
      fields.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur.trim());
  return fields;
}

/** 两列表头识别：首行第一列像「客户消息」、第二列像「客服回复」 */
function isTwoColumnHeader(fields: string[]): boolean {
  if (fields.length < 2) return false;
  const norm = (s: string) => s.replace(/[\s　]+/g, '').toLowerCase();
  const c = norm(fields[0]);
  const s = norm(fields[1]);
  const customerHead = ['customermsg', 'customer', '客户消息', '客户', '买家消息', '顾客消息'];
  const servicerHead = [
    'servicerreply',
    'servicer',
    'reply',
    '客服回复',
    '客服消息',
    '客服',
    '商家回复',
    '商家消息',
    '回复',
  ];
  return customerHead.includes(c) && servicerHead.includes(s);
}

/**
 * 解析聊天记录原文。
 * 行式与 CSV 自动判别（首行两列表头 → CSV 模式）；未识别角色的 `xxx:` 行跳过并记原因。
 */
export function parseChatLog(raw: string, opts?: { maxLines?: number }): ChatLogParseResult {
  const maxLines = opts?.maxLines ?? MAX_LINES;
  const text = (raw ?? '').replace(/^﻿/, '');
  const lines = text.split(/\r?\n/);

  if (!text.trim()) {
    return { pairs: [], turnCount: 0, skipped: [], fatal: '内容为空' };
  }
  if (lines.length > maxLines) {
    return {
      pairs: [],
      turnCount: 0,
      skipped: [],
      fatal: `内容超过 ${maxLines} 行上限（当前 ${lines.length} 行），请拆分后分批导入`,
    };
  }

  const skipped: ChatLogParseResult['skipped'] = [];
  const skip = (line: number, reason: string) => {
    if (skipped.length < MAX_SKIPPED) skipped.push({ line, reason });
  };

  // CSV 两列模式
  const firstFields = splitCsvLine(lines[0]);
  if (isTwoColumnHeader(firstFields)) {
    const pairs: ChatLogPair[] = [];
    let turnCount = 0;
    for (let i = 1; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      const f = splitCsvLine(lines[i]);
      if (f.length < 2 || !f[0] || !f[1]) {
        skip(i + 1, 'CSV 行不足两列或缺内容（列数: ' + f.length + '）');
        continue;
      }
      pairs.push({ customerMsg: f[0].slice(0, 2000), servicerReply: f[1].slice(0, 2000) });
      turnCount += 2;
    }
    return { pairs, turnCount, skipped };
  }

  // 行式对话模式：时间戳剥离 → 角色识别 → 同角色合并 → 客户轮+客服轮配对
  type Turn = { role: 'customer' | 'servicer'; content: string };
  const turns: Turn[] = [];
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (!rawLine.trim()) continue;
    const line = stripTimestampPrefix(rawLine.trim());
    const m = extractRole(line);
    if (!m) {
      if (turns.length > 0) {
        // 无法识别但有上下文：视为上一条消息的换行续行（宽松）
        turns[turns.length - 1].content += `\n${line}`;
      } else {
        skip(i + 1, '未识别的角色标记（请在行首使用 客户:/客服: 等别名）');
      }
      continue;
    }
    const last = turns[turns.length - 1];
    if (last && last.role === m.role) {
      last.content += `\n${m.content}`;
    } else {
      turns.push({ role: m.role, content: m.content });
    }
  }

  const pairs: ChatLogPair[] = [];
  let pendingCustomer: string | null = null;
  let turnCount = 0;
  for (const t of turns) {
    turnCount++;
    if (t.role === 'customer') {
      // 连续客户轮：无回复的上一条被替换（只保留最后一条待配对）
      pendingCustomer = t.content;
    } else if (pendingCustomer !== null) {
      pairs.push({
        customerMsg: pendingCustomer.slice(0, 2000),
        servicerReply: t.content.slice(0, 2000),
      });
      pendingCustomer = null;
    }
    // 开场就是客服发言（无前导客户消息）：计轮次不成对
  }

  return { pairs, turnCount, skipped };
}

export interface SampledPairs {
  pairs: ChatLogPair[];
  total: number; // 原始对数
  truncated: boolean; // 是否发生抽样/截断
}

/**
 * 提炼素材抽样：等距抽样保持时序覆盖（首尾必含），单对截 300 字，累计超 maxChars 停。
 * pairs ≤ maxPairs 全取。
 */
export function samplePairsForAnalysis(
  pairs: ChatLogPair[],
  maxPairs = 40,
  maxChars = 20_000,
): SampledPairs {
  const total = pairs.length;
  if (total === 0) return { pairs: [], total: 0, truncated: false };

  const clip = (p: ChatLogPair): ChatLogPair => ({
    customerMsg: p.customerMsg.slice(0, 300),
    servicerReply: p.servicerReply.slice(0, 300),
  });

  if (total <= maxPairs) {
    const clipped = pairs.map(clip);
    let chars = 0;
    const out: ChatLogPair[] = [];
    let truncated = false;
    for (const p of clipped) {
      const size = p.customerMsg.length + p.servicerReply.length;
      if (chars + size > maxChars) {
        truncated = true;
        break;
      }
      chars += size;
      out.push(p);
    }
    return { pairs: out, total, truncated: truncated || out.length < total };
  }

  // 等距抽样：首尾必含，间隔均匀
  const step = (total - 1) / (maxPairs - 1);
  const out: ChatLogPair[] = [];
  let chars = 0;
  for (let i = 0; i < maxPairs; i++) {
    const idx = Math.round(i * step);
    const p = clip(pairs[idx]);
    const size = p.customerMsg.length + p.servicerReply.length;
    if (chars + size > maxChars) break;
    chars += size;
    out.push(p);
  }
  return { pairs: out, total, truncated: true };
}
