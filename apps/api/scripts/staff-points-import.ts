/**
 * 员工销售积分存量导入（D5-B，切换窗口一次性工具；真实导入不执行——交付+测试数据自验即止）
 *
 * 输入：mono 管理后台「美容师积分账户」导出的运营文件（CSV，UTF-8）。
 * 列名（按表头解析，顺序无关；Excel 导出后另存 CSV UTF-8 即可）：
 *   手机号 | 姓名 | identityType | identityExtId | 销售积分(余额) | 品牌(brandId|品牌名)
 * 解析账户只用 identityType + identityExtId（=user_expert.id），手机号/姓名
 * 仅随导出文件存档，不做任何猜测匹配（无档案行落 failed 清单，运营核对）。
 *
 * 幂等：每行 IMPORT 流水 credentialId = `IMPORT:<batchId>:<行号>`（全局唯一索引兜底），
 * 同一批次号重跑自动跳过已导入行；账户 upsert 余额增量累加、totalEarned 只累正数。
 *
 * 运行：
 *   pnpm --filter @meiliclub/api exec tsx scripts/staff-points-import.ts \
 *     --file /path/to/export.csv --batch-id 20261209-01 [--dry-run]
 */
import { config } from 'dotenv';
config({ path: '../../.env' });
import { readFileSync } from 'node:fs';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@meiliclub/database';

// ─── CLI 参数 ────────────────────────────────────────────────
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const FILE = arg('file');
const BATCH_ID = arg('batch-id');
const DRY_RUN = process.argv.includes('--dry-run');
if (!FILE || !BATCH_ID) {
  console.error(
    '用法: tsx scripts/staff-points-import.ts --file <csv> --batch-id <批次号> [--dry-run]',
  );
  process.exit(1);
}

// ─── CSV 解析（RFC4180 简表：双引号转义 + 逗号/换行；UTF-8/BOM）─────────────
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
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
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

/** 表头别名 → 标准键 */
const HEADER_ALIASES: Record<string, string> = {
  手机号: 'phone',
  姓名: 'name',
  identitytype: 'identityType',
  identityExtId: 'identityExtId',
  identityextid: 'identityExtId',
  销售积分: 'points',
  '销售积分(余额)': 'points',
  销售积分余额: 'points',
  余额: 'points',
  brandid: 'brandId',
  品牌: 'brand',
  品牌名: 'brand',
};

function normalizeHeader(raw: string): string {
  return HEADER_ALIASES[raw.trim()] ?? HEADER_ALIASES[raw.trim().toLowerCase()] ?? raw.trim();
}

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  try {
    const text = readFileSync(FILE!, 'utf-8');
    const rows = parseCsv(text);
    if (rows.length < 2) {
      console.error('CSV 为空或缺表头');
      process.exit(1);
    }
    const headers = rows[0].map(normalizeHeader);
    const need = ['identityType', 'identityExtId', 'points'];
    for (const key of need) {
      if (!headers.includes(key)) {
        console.error(`CSV 缺必需列: ${key}（表头：${headers.join(', ')}）`);
        process.exit(1);
      }
    }

    let imported = 0;
    let skipped = 0;
    let zeroBalance = 0;
    const failed: Array<{ row: number; reason: string }> = [];

    for (let i = 1; i < rows.length; i++) {
      const rowNo = i; // 行号含表头偏移（数据首行=1），导出文件可对照
      const record: Record<string, string> = {};
      headers.forEach((h, idx) => {
        record[h] = (rows[i][idx] ?? '').trim();
      });

      const identityType = (record.identityType || '').toLowerCase();
      const identityExtId = Number.parseInt(record.identityExtId || '', 10);
      const points = Number.parseInt((record.points || '').replace(/[,，\s]/g, ''), 10);

      if (identityType !== 'expert' && identityType !== 'guide') {
        failed.push({ row: rowNo, reason: `identityType 非法: ${record.identityType}` });
        continue;
      }
      if (!Number.isInteger(identityExtId) || identityExtId <= 0) {
        failed.push({ row: rowNo, reason: `identityExtId 非法: ${record.identityExtId}` });
        continue;
      }
      if (!Number.isInteger(points) || points < 0) {
        failed.push({ row: rowNo, reason: `销售积分非法: ${record.points}` });
        continue;
      }
      if (points === 0) {
        zeroBalance++;
        continue;
      }

      const credentialId = `IMPORT:${BATCH_ID}:${rowNo}`;
      const seen = await prisma.staffPointsLedger.findUnique({
        where: { credentialId },
        select: { id: true },
      });
      if (seen) {
        skipped++;
        continue;
      }

      if (DRY_RUN) {
        imported++;
        console.log(
          `[dry-run] 将导入 ${identityType}#${identityExtId} +${points}（行 ${rowNo}，${record.name || ''} ${record.phone || ''}）`,
        );
        continue;
      }

      // 单行事务：账户 upsert + IMPORT 流水（balanceAfter 连续）；失败行收集不中断批次
      try {
        await prisma.$transaction(async (tx) => {
          const account = await tx.staffPointsAccount.upsert({
            where: { identityType_identityExtId: { identityType, identityExtId } },
            create: {
              identityType,
              identityExtId,
              brandId: Number.parseInt(record.brandId || '', 10) || 0,
              name: record.name || '',
              balance: points,
              totalEarned: points,
            },
            update: {
              balance: { increment: points },
              totalEarned: { increment: points },
            },
          });
          await tx.staffPointsLedger.create({
            data: {
              accountId: account.id,
              type: 'IMPORT',
              amount: points,
              balanceAfter: account.balance,
              credentialId,
              sourceId: BATCH_ID,
            },
          });
        });
        imported++;
      } catch (err: any) {
        failed.push({ row: rowNo, reason: err?.message || String(err) });
      }
    }

    console.log('─'.repeat(50));
    console.log(
      `批次 ${BATCH_ID}${DRY_RUN ? '（dry-run，未写库）' : ''}：` +
        `导入 ${imported}，重跑跳过 ${skipped}，零余额 ${zeroBalance}，失败 ${failed.length}`,
    );
    if (failed.length > 0) {
      console.log('失败清单:');
      for (const f of failed) console.log(`  行 ${f.row}: ${f.reason}`);
      process.exitCode = 2;
    }
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main();
