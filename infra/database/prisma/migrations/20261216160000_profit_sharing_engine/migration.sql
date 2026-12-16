-- 第 2 步三方分账规则与记账流水引擎（只记账不真动账；全部幂等，零存量回填）

-- CreateEnum（幂等：DO 块吞 duplicate_object）
DO $$ BEGIN CREATE TYPE "ProfitSharingBeneficiary" AS ENUM ('DEALER', 'STORE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "ProfitSharingRuleScope" AS ENUM ('DEFAULT', 'CATEGORY', 'PRODUCT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "ProfitSharingLedgerStatus" AS ENUM ('PENDING', 'SETTLED_OFFLINE', 'VOID'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "SettlementStatementStatus" AS ENUM ('PENDING', 'SETTLED_OFFLINE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- CreateTable: profit_sharing_rules
CREATE TABLE IF NOT EXISTS "profit_sharing_rules" (
    "id" TEXT NOT NULL,
    "beneficiary" "ProfitSharingBeneficiary" NOT NULL,
    "scope" "ProfitSharingRuleScope" NOT NULL,
    "category" TEXT,
    "product_id" TEXT,
    "rate_bps" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "effective_from" TIMESTAMP(3),
    "effective_to" TIMESTAMP(3),
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profit_sharing_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable: profit_sharing_ledgers
CREATE TABLE IF NOT EXISTS "profit_sharing_ledgers" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "order_no" TEXT NOT NULL,
    "source" "OrderSource" NOT NULL,
    "calc_base_fen" INTEGER NOT NULL,
    "dealer_rate_bps" INTEGER NOT NULL DEFAULT 0,
    "dealer_amount_fen" INTEGER NOT NULL DEFAULT 0,
    "store_rate_bps" INTEGER NOT NULL DEFAULT 0,
    "store_amount_fen" INTEGER NOT NULL DEFAULT 0,
    "brand_amount_fen" INTEGER NOT NULL DEFAULT 0,
    "dealer_external_id" INTEGER,
    "store_external_id" INTEGER,
    "store_id" TEXT,
    "dealer_id" TEXT,
    "dealer_merchant_id" TEXT,
    "store_merchant_id" TEXT,
    "status" "ProfitSharingLedgerStatus" NOT NULL DEFAULT 'PENDING',
    "settled_at" TIMESTAMP(3),
    "settled_by" TEXT,
    "settle_note" TEXT,
    "rule_snapshot" JSONB,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profit_sharing_ledgers_pkey" PRIMARY KEY ("id")
);

-- CreateTable: settlement_statements
CREATE TABLE IF NOT EXISTS "settlement_statements" (
    "id" TEXT NOT NULL,
    "beneficiary_type" "ProfitSharingBeneficiary" NOT NULL,
    "beneficiary_key" TEXT NOT NULL,
    "beneficiary_name" TEXT NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "order_count" INTEGER NOT NULL DEFAULT 0,
    "total_base_fen" INTEGER NOT NULL DEFAULT 0,
    "total_amount_fen" INTEGER NOT NULL DEFAULT 0,
    "status" "SettlementStatementStatus" NOT NULL DEFAULT 'PENDING',
    "settled_at" TIMESTAMP(3),
    "settled_by" TEXT,
    "settle_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "settlement_statements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_ledgers_order_id_key" ON "profit_sharing_ledgers"("order_id");
CREATE INDEX IF NOT EXISTS "profit_sharing_ledgers_status_idx" ON "profit_sharing_ledgers"("status");
CREATE INDEX IF NOT EXISTS "profit_sharing_ledgers_dealer_external_id_idx" ON "profit_sharing_ledgers"("dealer_external_id");
CREATE INDEX IF NOT EXISTS "profit_sharing_ledgers_store_external_id_idx" ON "profit_sharing_ledgers"("store_external_id");
CREATE INDEX IF NOT EXISTS "profit_sharing_ledgers_store_id_idx" ON "profit_sharing_ledgers"("store_id");
CREATE INDEX IF NOT EXISTS "profit_sharing_ledgers_recorded_at_idx" ON "profit_sharing_ledgers"("recorded_at");
CREATE INDEX IF NOT EXISTS "profit_sharing_ledgers_status_recorded_at_idx" ON "profit_sharing_ledgers"("status", "recorded_at");

CREATE UNIQUE INDEX IF NOT EXISTS "settlement_statements_beneficiary_type_beneficiary_key_period_start_period_end_key"
  ON "settlement_statements"("beneficiary_type", "beneficiary_key", "period_start", "period_end");
CREATE INDEX IF NOT EXISTS "settlement_statements_period_start_period_end_idx" ON "settlement_statements"("period_start", "period_end");
CREATE INDEX IF NOT EXISTS "settlement_statements_status_idx" ON "settlement_statements"("status");

CREATE INDEX IF NOT EXISTS "profit_sharing_rules_beneficiary_scope_idx" ON "profit_sharing_rules"("beneficiary", "scope");
CREATE INDEX IF NOT EXISTS "profit_sharing_rules_category_idx" ON "profit_sharing_rules"("category");
CREATE INDEX IF NOT EXISTS "profit_sharing_rules_product_id_idx" ON "profit_sharing_rules"("product_id");
CREATE INDEX IF NOT EXISTS "profit_sharing_rules_enabled_idx" ON "profit_sharing_rules"("enabled");

-- 分层唯一性：Postgres 唯一索引中 NULL 互不相等，必须用 partial unique index 才可靠
CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_rules_default_uq"
  ON "profit_sharing_rules"("beneficiary") WHERE "scope" = 'DEFAULT';
CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_rules_category_uq"
  ON "profit_sharing_rules"("beneficiary", "category") WHERE "scope" = 'CATEGORY';
CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_rules_product_uq"
  ON "profit_sharing_rules"("beneficiary", "product_id") WHERE "scope" = 'PRODUCT';
