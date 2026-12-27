import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATION_PATH = resolve(
  __dirname,
  '../../../../../../infra/database/prisma/migrations/20270104120000_profit_sharing_batches/migration.sql',
);
const rawSql = readFileSync(MIGRATION_PATH, 'utf8');
const sql = rawSql
  .split('\n')
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n');

describe('20270104120000_profit_sharing_batches 迁移契约', () => {
  it('建表/枚举/索引/外键全部幂等（可重复执行）', () => {
    expect(sql).toContain('CREATE TYPE "ProfitSharingBatchStatus"');
    expect(sql).toContain('EXCEPTION WHEN duplicate_object THEN NULL');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "profit_sharing_batches"');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "profit_sharing_batch_items"');
    expect(sql).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_batches_batch_no_key"',
    );
    expect(sql).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_batch_items_ledger_beneficiary_active_key"',
    );
    expect(sql).toContain('WHERE "removed_at" IS NULL');
    expect(sql).toContain('ADD CONSTRAINT "profit_sharing_batch_items_batch_id_fkey"');
    expect(sql).toContain('ON DELETE CASCADE');
  });

  it('回填口径：仅 SETTLED_OFFLINE 对账单（DEALER/STORE/BEAUTICIAN）→ SETTLED/OFFLINE 批次，确定性 id/批次号 + ON CONFLICT DO NOTHING', () => {
    expect(sql).toContain(`'legacy_stmt_' || s."id"`);
    expect(sql).toContain(
      `'PB' || to_char(COALESCE(s."settled_at", s."created_at") AT TIME ZONE 'UTC', 'YYYYMMDD')`,
    );
    expect(sql).toContain(`WHERE s."status" = 'SETTLED_OFFLINE'`);
    expect(sql).toContain(`AND s."beneficiary_type" IN ('DEALER', 'STORE', 'BEAUTICIAN')`);
    expect(sql).toContain(`'SETTLED'::"ProfitSharingBatchStatus"`);
    expect(sql).toContain(`'OFFLINE'::"ProfitSharingBatchSettlementMethod"`);
    // PENDING 对账单不迁移
    expect(sql).not.toContain(`s."status" = 'PENDING'`);
    expect(sql.match(/ON CONFLICT DO NOTHING/g)?.length).toBe(2);
  });

  it('回填明细口径对齐旧 buildStatementLedgerWhere：排除 VOID、周期左闭右开、整数 key、门店双口径', () => {
    expect(sql).toContain(`l."status" <> 'VOID'`);
    expect(sql).toContain(`l."recorded_at" >= s."period_start"`);
    expect(sql).toContain(`l."recorded_at" < s."period_end"`);
    expect(sql).toContain(`s."beneficiary_key" ~ '^-?[0-9]+$'`);
    expect(sql).toContain(`l."dealer_external_id" = s."beneficiary_key"::int`);
    expect(sql).toContain(`l."beautician_external_id" = s."beneficiary_key"::int`);
    expect(sql).toContain(`l."store_id" = s."beneficiary_key"`);
    expect(sql).toContain(`l."store_id" IS NULL`);
    expect(sql).toContain(`l."store_external_id" = s."beneficiary_key"::int`);
    expect(sql).toContain(`l."dealer_amount_fen" > 0`);
    expect(sql).toContain(`l."store_amount_fen" > 0`);
    expect(sql).toContain(`l."beautician_amount_fen" > 0`);
    expect(sql).toContain(`'legacy_stmt_item_' || s."id" || '_' || l."id"`);
    // 旧台账/流水状态不动
    expect(sql).not.toMatch(/UPDATE\s+"settlement_statements"/i);
    expect(sql).not.toMatch(/UPDATE\s+"profit_sharing_ledgers"/i);
    expect(sql).not.toMatch(/DELETE\s+FROM/i);
  });
});
