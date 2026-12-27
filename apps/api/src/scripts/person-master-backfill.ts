/**
 * 人员主档批 2：meiliclub 侧 person_ext_id 回填（一次性/可反复执行，幂等）
 *
 * 背景：luolifen-mono 新增人员主档 base_person（personId）；本仓三张人员表追加可空列
 * person_ext_id（迁移 20270105120000_person_master_person_ext_id），由回填脚本/写路径补齐：
 *   - channel_store_staff.external_id → mono user_expert.personId（映射文件 expertIds）
 *   - staff_accounts.staff_ext_id     → mono staff_staff.personId（映射文件 staffIds）
 *   - employees.wecom_userid 唯一命中 → 映射 wecomUserid；未命中再按规范化 phone 唯一命中
 * 只补空、不覆盖已有 person_ext_id；多命中/无命中不猜，输出人工清单报表。
 *
 * 前置步骤（重要）：
 *   先在 meiliclub 执行一次企微通讯录手机号同步，补齐 employees.phone，否则绝大多数
 *   Employee 无手机号只能靠 wecomUserid 命中：
 *     - 管理后台：企微联系 → 员工 →「同步手机号」按钮（tRPC employee.syncPhonesFromWecom）
 *     - 代码入口：apps/api/src/modules/employee/services/employee.service.ts#syncPhonesFromWecom
 *     - 需要企微通讯录成员手机号读取权限，且成员通讯录已填手机号。
 *
 * 输入文件（mono 批 2 PR #63 导出格式，UTF-8 JSON；也容错裸数组/CSV）：
 *   顶层：{ format, version, encoding, generatedAt, mode, note, fields, persons: [...] }
 *   persons 数组只含在职未合并 person；每项字段（蛇形/驼形别名均容错）：
 *     { "personId": 1, "personName": "张三", "phone": "13800000001", "wecomUserid": "zhangxl",
 *       "expertIds": [301], "guideIds": [11], "staffIds": [12], "baseUserIds": [34] }
 *   personId 为 null/缺失的条目（mono dry-run 预览导出可能为 null）跳过并计数提示，
 *   需在 mono 侧 --apply 后重新导出再跑本脚本。
 *   （数组字段也接受 JSON 字符串 " [301,302] " 或 "301|302" / "301,302" / "301;302"）
 *   CSV：首行表头 personId,phone,wecomUserid,expertIds,guideIds,staffIds,baseUserIds
 *     （数组列写法同上；按扩展名 .csv 或首字符非 {/[ 自动识别）
 *   guideIds / baseUserIds 本期仅解析保留（批 3 配对/身份交叉校验用），不参与写库。
 *
 * 运行（仓库内）：PERSON_MAP_FILE=/path/to/person-map.json pnpm --filter @meiliclub/api exec tsx src/scripts/person-master-backfill.ts
 * 运行（容器内）：PERSON_MAP_FILE=/data/person-map.json node /app/dist/scripts/person-master-backfill.js
 * 也可用位置参数传映射文件：tsx src/scripts/person-master-backfill.ts /path/to/person-map.csv
 * 演练（不写库）：DRY_RUN=1 PERSON_MAP_FILE=... node /app/dist/scripts/person-master-backfill.js
 * 人工清单报表落盘：REPORT_FILE=/tmp/person-backfill-report.json（缺省只打印到 stdout）
 * 幂等：updateMany where { personExtId: null }，重复执行第二遍应为 0 更新。
 */
import * as fs from 'fs';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@meiliclub/database';

// ============================================
// 纯逻辑（可单测）
// ============================================

export interface PersonMapping {
  personId: number;
  normalizedPhone: string | null;
  wecomUserid: string | null;
  expertIds: number[];
  guideIds: number[];
  staffIds: number[];
  baseUserIds: number[];
}

export interface PersonIndex {
  byExpertId: Map<number, Set<number>>;
  byStaffId: Map<number, Set<number>>;
  byWecomUserid: Map<string, Set<number>>;
  byPhone: Map<string, Set<number>>;
}

export type MatchStatus = 'kept' | 'filled' | 'ambiguous' | 'no_match';

export interface MatchPlan {
  status: MatchStatus;
  /** filled 时为目标 personId；kept 为现有值 */
  personExtId?: number;
  /** kept 的现有值 */
  existingPersonExtId?: number;
  candidates?: number[];
  reason?: string;
}

export interface StoreStaffRow {
  id: string;
  externalId: number;
  personExtId: number | null;
}

export interface StaffAccountRow {
  id: string;
  staffExtId: number;
  personExtId: number | null;
}

export interface EmployeeRow {
  id: string;
  wecomUserid: string | null;
  phone: string | null;
  personExtId: number | null;
}

/** 规范化手机号：trim、去空格/连字符/括号、去 +86/0086/86 前缀；非 11 位合法大陆手机号返回 null */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  let digits = String(raw)
    .trim()
    .replace(/[\s\-()（）]/g, '');
  if (!digits) return null;
  if (digits.startsWith('+86')) digits = digits.slice(3);
  else if (digits.startsWith('0086')) digits = digits.slice(4);
  else if (/^861[3-9]\d{9}$/.test(digits)) digits = digits.slice(2);
  if (!/^1[3-9]\d{9}$/.test(digits)) return null;
  return digits;
}

/** 企微 userid 归一：trim；空串视作无值 */
export function normalizeWecomUserid(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

function toPositiveInt(v: unknown): number | null {
  if (typeof v === 'number') return Number.isInteger(v) && v > 0 ? v : null;
  if (typeof v === 'string') {
    const t = v.trim();
    if (!/^\d+$/.test(t)) return null;
    const n = Number(t);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

/** 解析 id 列表字段：数组 / JSON 数组字符串 / 分隔符字符串（| , ; 空格） */
export function parseIdList(raw: unknown): number[] {
  const out = new Set<number>();
  const push = (v: unknown) => {
    const n = toPositiveInt(v);
    if (n != null) out.add(n);
  };
  if (Array.isArray(raw)) {
    for (const item of raw) push(item);
    return [...out];
  }
  if (typeof raw === 'number') {
    push(raw);
    return [...out];
  }
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return [];
    if (text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) {
          for (const item of parsed) push(item);
          return [...out];
        }
      } catch {
        // 落到分隔符解析
      }
    }
    for (const part of text.split(/[|,;\s]+/)) push(part);
  }
  return [...out];
}

function pickField(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    if (obj[k] !== undefined) return obj[k];
  }
  return undefined;
}

export interface PersonMapParseResult {
  mappings: PersonMapping[];
  /** personId 为 null/缺失/非法而跳过的条目数（mono dry-run 预览导出常见，需 apply 后重导） */
  skipped: number;
}

/** 容错解析映射条目（接受数组或 { persons|items|data|records }），带跳过计数 */
export function parsePersonMapWithStats(raw: unknown): PersonMapParseResult {
  let rows: unknown[];
  if (Array.isArray(raw)) {
    rows = raw;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const list = pickField(obj, ['persons', 'items', 'data', 'records', 'list']);
    rows = Array.isArray(list) ? list : [];
  } else {
    rows = [];
  }

  const out: PersonMapping[] = [];
  let skipped = 0;
  for (const rawRow of rows) {
    if (!rawRow || typeof rawRow !== 'object') {
      skipped++;
      continue;
    }
    const row = rawRow as Record<string, unknown>;
    const personId = toPositiveInt(
      pickField(row, ['personId', 'person_id', 'personID', 'id', 'person']),
    );
    if (personId == null) {
      skipped++;
      continue;
    }
    out.push({
      personId,
      normalizedPhone: normalizePhone(
        pickField(row, ['phone', 'mobile', 'phoneNumber', 'phone_number']) as string | null,
      ),
      wecomUserid: normalizeWecomUserid(
        pickField(row, [
          'wecomUserid',
          'wecom_userid',
          'wecomUserId',
          'wecom_user_id',
          'qywxUserId',
          'qywx_user_id',
        ]),
      ),
      expertIds: parseIdList(pickField(row, ['expertIds', 'expert_ids', 'expertId', 'expert_id'])),
      guideIds: parseIdList(pickField(row, ['guideIds', 'guide_ids', 'guideId', 'guide_id'])),
      staffIds: parseIdList(pickField(row, ['staffIds', 'staff_ids', 'staffId', 'staff_id'])),
      baseUserIds: parseIdList(
        pickField(row, ['baseUserIds', 'base_user_ids', 'baseUserId', 'base_user_id']),
      ),
    });
  }
  return { mappings: out, skipped };
}

/** 容错解析映射条目（只要 mappings 的便捷封装） */
export function parsePersonMap(raw: unknown): PersonMapping[] {
  return parsePersonMapWithStats(raw).mappings;
}

/** 轻量 CSV 解析：支持双引号转义与 CRLF，返回二维数组 */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return rows;
}

const HEADER_ALIASES: Record<string, string> = {
  personid: 'personId',
  person_id: 'personId',
  id: 'personId',
  phone: 'phone',
  mobile: 'phone',
  wecomuserid: 'wecomUserid',
  wecom_userid: 'wecomUserid',
  qywxuserid: 'wecomUserid',
  qywx_user_id: 'wecomUserid',
  expertids: 'expertIds',
  expert_ids: 'expertIds',
  guideids: 'guideIds',
  guide_ids: 'guideIds',
  staffids: 'staffIds',
  staff_ids: 'staffIds',
  baseuserids: 'baseUserIds',
  base_user_ids: 'baseUserIds',
};

/** 解析映射文件文本：首字符 {/[ 当 JSON，否则按 CSV 表头解析，带跳过计数 */
export function parsePersonMapTextWithStats(text: string): PersonMapParseResult {
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return { mappings: [], skipped: 0 };
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parsePersonMapWithStats(JSON.parse(trimmed));
  }
  const rows = parseCsvRows(trimmed);
  if (rows.length < 2) return { mappings: [], skipped: 0 };
  const headers = rows[0].map((h) => HEADER_ALIASES[h.trim().toLowerCase()] ?? h.trim());
  const objects: Record<string, unknown>[] = [];
  for (const cells of rows.slice(1)) {
    if (cells.every((c) => c.trim() === '')) continue;
    const obj: Record<string, unknown> = {};
    headers.forEach((h, i) => {
      obj[h] = cells[i];
    });
    objects.push(obj);
  }
  return parsePersonMapWithStats(objects);
}

/** 解析映射文件文本，只要 mappings 的便捷封装 */
export function parsePersonMapText(text: string): PersonMapping[] {
  return parsePersonMapTextWithStats(text).mappings;
}

/** 建索引：同一 id/身份键命中多个 person 时全部保留（匹配阶段据此判歧义） */
export function buildPersonIndex(mappings: PersonMapping[]): PersonIndex {
  const add = <K>(map: Map<K, Set<number>>, key: K, personId: number) => {
    const set = map.get(key);
    if (set) set.add(personId);
    else map.set(key, new Set([personId]));
  };
  const index: PersonIndex = {
    byExpertId: new Map(),
    byStaffId: new Map(),
    byWecomUserid: new Map(),
    byPhone: new Map(),
  };
  for (const m of mappings) {
    for (const id of m.expertIds) add(index.byExpertId, id, m.personId);
    for (const id of m.staffIds) add(index.byStaffId, id, m.personId);
    if (m.wecomUserid) add(index.byWecomUserid, m.wecomUserid, m.personId);
    if (m.normalizedPhone) add(index.byPhone, m.normalizedPhone, m.personId);
  }
  return index;
}

function resolveSet(set: Set<number> | undefined, source: string): MatchPlan {
  if (!set || set.size === 0) return { status: 'no_match', reason: `${source} 未命中` };
  if (set.size > 1) {
    return {
      status: 'ambiguous',
      candidates: [...set].sort((a, b) => a - b),
      reason: `${source} 多命中`,
    };
  }
  return { status: 'filled', personExtId: [...set][0] };
}

/** channel_store_staff：external_id → expertIds */
export function planStoreStaffMatch(row: StoreStaffRow, index: PersonIndex): MatchPlan {
  if (row.personExtId != null) {
    return { status: 'kept', existingPersonExtId: row.personExtId };
  }
  return resolveSet(index.byExpertId.get(row.externalId), `expertIds[${row.externalId}]`);
}

/** staff_accounts：staff_ext_id → staffIds */
export function planStaffAccountMatch(row: StaffAccountRow, index: PersonIndex): MatchPlan {
  if (row.personExtId != null) {
    return { status: 'kept', existingPersonExtId: row.personExtId };
  }
  return resolveSet(index.byStaffId.get(row.staffExtId), `staffIds[${row.staffExtId}]`);
}

/** employees：先 wecomUserid 命中，再规范化 phone 唯一命中（均要求唯一，多命中不猜） */
export function planEmployeeMatch(row: EmployeeRow, index: PersonIndex): MatchPlan {
  if (row.personExtId != null) {
    return { status: 'kept', existingPersonExtId: row.personExtId };
  }
  const wecomUserid = normalizeWecomUserid(row.wecomUserid);
  if (wecomUserid) {
    const byWecom = resolveSet(index.byWecomUserid.get(wecomUserid), `wecomUserid[${wecomUserid}]`);
    if (byWecom.status !== 'no_match') return byWecom;
  }
  const phone = normalizePhone(row.phone);
  if (!phone) {
    return {
      status: 'no_match',
      reason: wecomUserid ? `wecomUserid[${wecomUserid}] 未命中且无有效手机号` : '无有效手机号',
    };
  }
  return resolveSet(index.byPhone.get(phone), `phone[${phone}]`);
}

export function isDryRun(raw: string | undefined): boolean {
  return raw === '1' || raw === 'true';
}

export function resolveMapFile(argv: string[], env: NodeJS.ProcessEnv): string | null {
  const fromEnv = env.PERSON_MAP_FILE?.trim();
  if (fromEnv) return fromEnv;
  const fromArg = argv[2]?.trim();
  return fromArg || null;
}

export interface ManualReportRow {
  table: string;
  id: string;
  key: string;
  status: 'ambiguous' | 'no_match';
  reason: string;
  candidates?: number[];
}

export interface TableResult {
  table: string;
  scanned: number;
  kept: number;
  filled: number;
  wouldFill: number;
  updated: number;
  ambiguous: number;
  noMatch: number;
}

/** 汇总回填结果（单测/主流程共用） */
export function planRowToReport(
  table: string,
  id: string,
  key: string,
  plan: MatchPlan,
): ManualReportRow | null {
  if (plan.status !== 'ambiguous' && plan.status !== 'no_match') return null;
  return {
    table,
    id,
    key,
    status: plan.status,
    reason: plan.reason ?? plan.status,
    ...(plan.candidates ? { candidates: plan.candidates } : {}),
  };
}

// ============================================
// 主流程
// ============================================

async function main() {
  // 容器内没有 .env（环境变量由容器注入），dotenv 不可用或文件缺失都不能报错
  try {
    const dotenv = require('dotenv');
    dotenv.config({ path: '../../.env' });
  } catch {
    // 忽略：环境变量已由运行时注入
  }

  const dryRun = isDryRun(process.env.DRY_RUN);
  const mapFile = resolveMapFile(process.argv, process.env);
  if (!mapFile) {
    console.error(
      '缺少人员映射文件：用 PERSON_MAP_FILE=/path/to/person-map.json 或位置参数传入（JSON/CSV）',
    );
    process.exitCode = 1;
    return;
  }
  if (!fs.existsSync(mapFile)) {
    console.error(`人员映射文件不存在: ${mapFile}`);
    process.exitCode = 1;
    return;
  }

  let parsed: PersonMapParseResult;
  try {
    parsed = parsePersonMapTextWithStats(fs.readFileSync(mapFile, 'utf8'));
  } catch (err: any) {
    console.error(`人员映射文件解析失败: ${err?.message ?? err}`);
    process.exitCode = 1;
    return;
  }
  const { mappings, skipped } = parsed;
  if (skipped > 0) {
    console.warn(
      `⚠ 跳过 ${skipped} 条 personId 为 null/缺失的条目（mono dry-run 预览导出？请在 mono 侧 --apply 后重新导出再执行本脚本）`,
    );
  }
  if (mappings.length === 0) {
    console.error('人员映射文件为空（未解析出任何 personId 条目）');
    process.exitCode = 1;
    return;
  }
  const index = buildPersonIndex(mappings);
  console.log(
    `人员映射: ${mappings.length} 人（跳过=${skipped} expertIds=${index.byExpertId.size} staffIds=${index.byStaffId.size} wecomUserid=${index.byWecomUserid.size} phone=${index.byPhone.size}）${dryRun ? ' [DRY_RUN 不写库]' : ''}`,
  );

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  try {
    const results: TableResult[] = [];
    const manual: ManualReportRow[] = [];

    // 1) channel_store_staff：external_id → expertIds
    {
      const rows = await prisma.storeStaff.findMany({
        select: { id: true, externalId: true, personExtId: true },
        orderBy: { externalId: 'asc' },
      });
      const result: TableResult = {
        table: 'channel_store_staff',
        scanned: rows.length,
        kept: 0,
        filled: 0,
        wouldFill: 0,
        updated: 0,
        ambiguous: 0,
        noMatch: 0,
      };
      for (const row of rows) {
        const plan = planStoreStaffMatch(row, index);
        if (plan.status === 'kept') {
          result.kept++;
        } else if (plan.status === 'filled') {
          result.filled++;
          if (dryRun) {
            result.wouldFill++;
          } else {
            const r = await prisma.storeStaff.updateMany({
              where: { id: row.id, personExtId: null },
              data: { personExtId: plan.personExtId },
            });
            result.updated += r.count;
          }
        } else {
          if (plan.status === 'ambiguous') result.ambiguous++;
          else result.noMatch++;
          const m = planRowToReport(
            'channel_store_staff',
            row.id,
            `external_id=${row.externalId}`,
            plan,
          );
          if (m) manual.push(m);
        }
      }
      results.push(result);
    }

    // 2) staff_accounts：staff_ext_id → staffIds
    {
      const rows = await prisma.staffAccount.findMany({
        select: { id: true, staffExtId: true, personExtId: true },
        orderBy: { staffExtId: 'asc' },
      });
      const result: TableResult = {
        table: 'staff_accounts',
        scanned: rows.length,
        kept: 0,
        filled: 0,
        wouldFill: 0,
        updated: 0,
        ambiguous: 0,
        noMatch: 0,
      };
      for (const row of rows) {
        const plan = planStaffAccountMatch(row, index);
        if (plan.status === 'kept') {
          result.kept++;
        } else if (plan.status === 'filled') {
          result.filled++;
          if (dryRun) {
            result.wouldFill++;
          } else {
            const r = await prisma.staffAccount.updateMany({
              where: { id: row.id, personExtId: null },
              data: { personExtId: plan.personExtId },
            });
            result.updated += r.count;
          }
        } else {
          if (plan.status === 'ambiguous') result.ambiguous++;
          else result.noMatch++;
          const m = planRowToReport(
            'staff_accounts',
            row.id,
            `staff_ext_id=${row.staffExtId}`,
            plan,
          );
          if (m) manual.push(m);
        }
      }
      results.push(result);
    }

    // 3) employees：wecomUserid 唯一命中 → 规范化 phone 唯一命中
    {
      const rows = await prisma.employee.findMany({
        select: { id: true, wecomUserid: true, phone: true, personExtId: true },
        orderBy: { createdAt: 'asc' },
      });
      const result: TableResult = {
        table: 'employees',
        scanned: rows.length,
        kept: 0,
        filled: 0,
        wouldFill: 0,
        updated: 0,
        ambiguous: 0,
        noMatch: 0,
      };
      for (const row of rows) {
        const plan = planEmployeeMatch(row, index);
        if (plan.status === 'kept') {
          result.kept++;
        } else if (plan.status === 'filled') {
          result.filled++;
          if (dryRun) {
            result.wouldFill++;
          } else {
            const r = await prisma.employee.updateMany({
              where: { id: row.id, personExtId: null },
              data: { personExtId: plan.personExtId },
            });
            result.updated += r.count;
          }
        } else {
          if (plan.status === 'ambiguous') result.ambiguous++;
          else result.noMatch++;
          const m = planRowToReport(
            'employees',
            row.id,
            `wecom_userid=${row.wecomUserid ?? ''}`,
            plan,
          );
          if (m) manual.push(m);
        }
      }
      results.push(result);
    }

    for (const r of results) {
      if (dryRun) {
        console.log(
          `[DRY_RUN] ${r.table}: 扫描=${r.scanned} 已有保留=${r.kept} 将补=${r.wouldFill} 多命中=${r.ambiguous} 无命中=${r.noMatch}`,
        );
      } else {
        console.log(
          `${r.table}: 扫描=${r.scanned} 已有保留=${r.kept} 命中=${r.filled} 实写=${r.updated} 多命中=${r.ambiguous} 无命中=${r.noMatch}`,
        );
      }
    }
    console.log(`人工清单: ${manual.length} 条（多命中/无命中不猜，需人工确认）`);
    for (const m of manual) {
      const cand = m.candidates ? ` 候选=${m.candidates.join(',')}` : '';
      console.log(`  [${m.status}] ${m.table} id=${m.id} ${m.key} ${m.reason}${cand}`);
    }

    const reportFile = process.env.REPORT_FILE?.trim();
    if (reportFile) {
      fs.writeFileSync(
        reportFile,
        JSON.stringify({ generatedAt: new Date().toISOString(), dryRun, results, manual }, null, 2),
      );
      console.log(`人工清单报表已写入: ${reportFile}`);
    }
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('人员主档回填脚本异常:', err);
    process.exitCode = 1;
  });
}
