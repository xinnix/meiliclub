-- 2026-12-27 手动分账批次（结算批次 + 发票 + 线下/微信放行）
-- 幂等、可重复执行：
--   1. 枚举 DO 块吞 duplicate_object
--   2. 表/索引 CREATE ... IF NOT EXISTS
--   3. 份额防重 partial unique index (ledger_id, beneficiary_type) WHERE removed_at IS NULL
--   4. 存量 SETTLED_OFFLINE 对账单幂等回填为 SETTLED 批次（OFFLINE）+ 按原 buildStatementLedgerWhere 口径生成份额明细
--      批次 id = 'legacy_stmt_' || statement.id、batch_no = 'PB' || yyyymmdd || '-L' || md5 前 6 位（确定性，ON CONFLICT DO NOTHING）
--      旧 settlement_statements 表与 ProfitSharingLedger.status 保留不动；PENDING 对账单不迁移。

-- CreateEnum（幂等）
DO $$ BEGIN CREATE TYPE "ProfitSharingBatchStatus" AS ENUM ('DRAFT', 'INVOICED', 'EXECUTING', 'SETTLED', 'PARTIAL_FAILED', 'CANCELLED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "ProfitSharingBatchSettlementMethod" AS ENUM ('OFFLINE', 'WX_PROFIT_SHARING'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- CreateTable: profit_sharing_batches
CREATE TABLE IF NOT EXISTS "profit_sharing_batches" (
    "id" TEXT NOT NULL,
    "batch_no" TEXT NOT NULL,
    "beneficiary_type" "ProfitSharingBeneficiary" NOT NULL,
    "beneficiary_key" TEXT NOT NULL,
    "beneficiary_name" TEXT NOT NULL,
    "period_start" TIMESTAMP(3),
    "period_end" TIMESTAMP(3),
    "order_count" INTEGER NOT NULL DEFAULT 0,
    "total_amount_fen" INTEGER NOT NULL DEFAULT 0,
    "status" "ProfitSharingBatchStatus" NOT NULL DEFAULT 'DRAFT',
    "invoice_no" TEXT,
    "invoice_amount_fen" INTEGER,
    "invoiced_at" TIMESTAMP(3),
    "invoice_image_urls" JSONB,
    "invoice_remark" TEXT,
    "invoiced_by_id" TEXT,
    "invoiced_by_name" TEXT,
    "invoiced_at_submit" TIMESTAMP(3),
    "settlement_method" "ProfitSharingBatchSettlementMethod",
    "settled_at" TIMESTAMP(3),
    "settled_by" TEXT,
    "settle_note" TEXT,
    "voucher_image_urls" JSONB,
    "created_by_id" TEXT,
    "created_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profit_sharing_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable: profit_sharing_batch_items
CREATE TABLE IF NOT EXISTS "profit_sharing_batch_items" (
    "id" TEXT NOT NULL,
    "batch_id" TEXT NOT NULL,
    "ledger_id" TEXT NOT NULL,
    "beneficiary_type" "ProfitSharingBeneficiary" NOT NULL,
    "beneficiary_key" TEXT NOT NULL,
    "amount_fen" INTEGER NOT NULL,
    "removed_at" TIMESTAMP(3),
    "removed_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "profit_sharing_batch_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_batches_batch_no_key" ON "profit_sharing_batches"("batch_no");
CREATE INDEX IF NOT EXISTS "profit_sharing_batches_beneficiary_type_beneficiary_key_status_idx" ON "profit_sharing_batches"("beneficiary_type", "beneficiary_key", "status");
CREATE INDEX IF NOT EXISTS "profit_sharing_batches_status_idx" ON "profit_sharing_batches"("status");
CREATE INDEX IF NOT EXISTS "profit_sharing_batches_created_at_idx" ON "profit_sharing_batches"("created_at");

CREATE INDEX IF NOT EXISTS "profit_sharing_batch_items_batch_id_idx" ON "profit_sharing_batch_items"("batch_id");
CREATE INDEX IF NOT EXISTS "profit_sharing_batch_items_ledger_id_idx" ON "profit_sharing_batch_items"("ledger_id");
CREATE INDEX IF NOT EXISTS "profit_sharing_batch_items_beneficiary_type_beneficiary_key_idx" ON "profit_sharing_batch_items"("beneficiary_type", "beneficiary_key");

-- 份额防重：同一条流水的同一受益方份额，同时只能属于一个未移除（removed_at IS NULL）的批次；
-- 批次取消时把 items.removed_at 置位释放份额。Prisma 不表达 partial unique index，这里手写。
CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_batch_items_ledger_beneficiary_active_key"
    ON "profit_sharing_batch_items"("ledger_id", "beneficiary_type")
    WHERE "removed_at" IS NULL;

-- AddForeignKey（幂等：约束已存在时跳过）
DO $$ BEGIN
    ALTER TABLE "profit_sharing_batch_items"
        ADD CONSTRAINT "profit_sharing_batch_items_batch_id_fkey"
        FOREIGN KEY ("batch_id") REFERENCES "profit_sharing_batches"("id")
        ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 兼容回填：存量 SETTLED_OFFLINE 对账单 → SETTLED 批次（OFFLINE）
-- 备注取 settle_note，结算时间取 settled_at，发票字段留空；批次号确定性生成，重跑 ON CONFLICT DO NOTHING。
INSERT INTO "profit_sharing_batches" (
    "id",
    "batch_no",
    "beneficiary_type",
    "beneficiary_key",
    "beneficiary_name",
    "period_start",
    "period_end",
    "order_count",
    "total_amount_fen",
    "status",
    "invoice_no",
    "invoice_amount_fen",
    "invoiced_at",
    "invoice_image_urls",
    "invoice_remark",
    "invoiced_by_id",
    "invoiced_by_name",
    "invoiced_at_submit",
    "settlement_method",
    "settled_at",
    "settled_by",
    "settle_note",
    "voucher_image_urls",
    "created_by_id",
    "created_by_name",
    "created_at",
    "updated_at"
)
SELECT
    'legacy_stmt_' || s."id",
    'PB' || to_char(COALESCE(s."settled_at", s."created_at") AT TIME ZONE 'UTC', 'YYYYMMDD')
        || '-L' || upper(substr(md5(s."id"), 1, 6)),
    s."beneficiary_type",
    s."beneficiary_key",
    s."beneficiary_name",
    s."period_start",
    s."period_end",
    s."order_count",
    s."total_amount_fen",
    'SETTLED'::"ProfitSharingBatchStatus",
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    'OFFLINE'::"ProfitSharingBatchSettlementMethod",
    s."settled_at",
    s."settled_by",
    s."settle_note",
    NULL,
    NULL,
    NULL,
    s."created_at",
    s."updated_at"
FROM "settlement_statements" s
WHERE s."status" = 'SETTLED_OFFLINE'
  AND s."beneficiary_type" IN ('DEALER', 'STORE', 'BEAUTICIAN')
ON CONFLICT DO NOTHING;

-- 兼容回填：按原 buildStatementLedgerWhere 口径为回填批次生成受益方份额明细（只记对应受益方列金额）
--   DEALER:     beneficiary_key 为整数 → ledger.dealer_external_id = key::int AND dealer_amount_fen > 0
--   BEAUTICIAN: beneficiary_key 为整数 → ledger.beautician_external_id = key::int AND beautician_amount_fen > 0
--   STORE:      ledger.store_id = key，或 store_id IS NULL 且 key 为整数、store_external_id = key::int；store_amount_fen > 0
-- 明细原 ledger 的 status 保留不动（仅排除 VOID）；重跑 ON CONFLICT DO NOTHING 幂等。
INSERT INTO "profit_sharing_batch_items" (
    "id",
    "batch_id",
    "ledger_id",
    "beneficiary_type",
    "beneficiary_key",
    "amount_fen",
    "removed_at",
    "removed_by_id",
    "created_at"
)
SELECT
    'legacy_stmt_item_' || s."id" || '_' || l."id",
    'legacy_stmt_' || s."id",
    l."id",
    s."beneficiary_type",
    s."beneficiary_key",
    CASE s."beneficiary_type"
        WHEN 'DEALER' THEN l."dealer_amount_fen"
        WHEN 'STORE' THEN l."store_amount_fen"
        WHEN 'BEAUTICIAN' THEN l."beautician_amount_fen"
    END,
    NULL,
    NULL,
    COALESCE(s."settled_at", s."created_at")
FROM "settlement_statements" s
JOIN "profit_sharing_batches" b
  ON b."id" = 'legacy_stmt_' || s."id"
JOIN "profit_sharing_ledgers" l
  ON l."status" <> 'VOID'
 AND l."recorded_at" >= s."period_start"
 AND l."recorded_at" < s."period_end"
 AND (
      (s."beneficiary_type" = 'DEALER'
        AND s."beneficiary_key" ~ '^-?[0-9]+$'
        AND l."dealer_external_id" = s."beneficiary_key"::int
        AND l."dealer_amount_fen" > 0)
   OR (s."beneficiary_type" = 'BEAUTICIAN'
        AND s."beneficiary_key" ~ '^-?[0-9]+$'
        AND l."beautician_external_id" = s."beneficiary_key"::int
        AND l."beautician_amount_fen" > 0)
   OR (s."beneficiary_type" = 'STORE'
        AND l."store_amount_fen" > 0
        AND (l."store_id" = s."beneficiary_key"
             OR (l."store_id" IS NULL
                 AND s."beneficiary_key" ~ '^[0-9]+$'
                 AND l."store_external_id" = s."beneficiary_key"::int)))
 )
WHERE s."status" = 'SETTLED_OFFLINE'
  AND s."beneficiary_type" IN ('DEALER', 'STORE', 'BEAUTICIAN')
ON CONFLICT DO NOTHING;
