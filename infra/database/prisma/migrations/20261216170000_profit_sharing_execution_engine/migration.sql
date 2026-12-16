-- 第 3 步批 3A：连锁品牌真实分账执行引擎（全部幂等，零存量回填）
-- 与 schema.prisma 的 ProfitSharingOrder / ProfitSharingReturn / ProfitSharingBill 对齐。

-- CreateEnum（幂等：DO 块吞 duplicate_object）
DO $$ BEGIN CREATE TYPE "ProfitSharingOrderStatus" AS ENUM ('PENDING', 'REQUESTED', 'FINISHED', 'FAILED', 'UNFREEZE_REQUESTED', 'UNFROZEN', 'UNFREEZE_FAILED', 'CANCELLED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "ProfitSharingReturnStatus" AS ENUM ('PENDING', 'PROCESSING', 'SUCCESS', 'FAILED', 'CANCELLED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "ProfitSharingBillStatus" AS ENUM ('APPLIED', 'DOWNLOADED', 'CHECKED', 'FAILED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- CreateTable: profit_sharing_orders
CREATE TABLE IF NOT EXISTS "profit_sharing_orders" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "order_no" TEXT NOT NULL,
    "out_order_no" TEXT NOT NULL,
    "transaction_id" TEXT,
    "brand_mchid" TEXT NOT NULL,
    "sp_mchid" TEXT NOT NULL,
    "amount_fen" INTEGER NOT NULL,
    "receivers" JSONB NOT NULL,
    "status" "ProfitSharingOrderStatus" NOT NULL DEFAULT 'PENDING',
    "completed_at" TIMESTAMP(3),
    "last_queried_at" TIMESTAMP(3),
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "last_error_code" TEXT,
    "last_error_msg" TEXT,
    "raw_response" JSONB,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "profit_sharing_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable: profit_sharing_returns
CREATE TABLE IF NOT EXISTS "profit_sharing_returns" (
    "id" TEXT NOT NULL,
    "out_return_no" TEXT NOT NULL,
    "profit_sharing_order_id" TEXT NOT NULL,
    "out_order_no" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "receiver_account" TEXT NOT NULL,
    "receiver_name" TEXT,
    "beneficiary" "ProfitSharingBeneficiary",
    "amount_fen" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "status" "ProfitSharingReturnStatus" NOT NULL DEFAULT 'PENDING',
    "return_order_no" TEXT,
    "fail_reason" TEXT,
    "raw_response" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profit_sharing_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable: profit_sharing_bills
CREATE TABLE IF NOT EXISTS "profit_sharing_bills" (
    "id" TEXT NOT NULL,
    "bill_date" TEXT NOT NULL,
    "bill_type" TEXT NOT NULL DEFAULT 'PROFIT_SHARING',
    "status" "ProfitSharingBillStatus" NOT NULL DEFAULT 'APPLIED',
    "download_url" TEXT,
    "sha256" TEXT,
    "summary" JSONB,
    "applied_at" TIMESTAMP(3),
    "downloaded_at" TIMESTAMP(3),
    "checked_at" TIMESTAMP(3),
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profit_sharing_bills_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_orders_order_id_key" ON "profit_sharing_orders"("order_id");
CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_orders_out_order_no_key" ON "profit_sharing_orders"("out_order_no");
CREATE INDEX IF NOT EXISTS "profit_sharing_orders_status_idx" ON "profit_sharing_orders"("status");
CREATE INDEX IF NOT EXISTS "profit_sharing_orders_order_no_idx" ON "profit_sharing_orders"("order_no");
CREATE INDEX IF NOT EXISTS "profit_sharing_orders_recorded_at_idx" ON "profit_sharing_orders"("recorded_at");
CREATE INDEX IF NOT EXISTS "profit_sharing_orders_status_recorded_at_idx" ON "profit_sharing_orders"("status", "recorded_at");

CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_returns_out_return_no_key" ON "profit_sharing_returns"("out_return_no");
CREATE INDEX IF NOT EXISTS "profit_sharing_returns_profit_sharing_order_id_idx" ON "profit_sharing_returns"("profit_sharing_order_id");
CREATE INDEX IF NOT EXISTS "profit_sharing_returns_order_id_idx" ON "profit_sharing_returns"("order_id");
CREATE INDEX IF NOT EXISTS "profit_sharing_returns_status_idx" ON "profit_sharing_returns"("status");
CREATE INDEX IF NOT EXISTS "profit_sharing_returns_out_order_no_idx" ON "profit_sharing_returns"("out_order_no");

CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_bills_bill_date_bill_type_key" ON "profit_sharing_bills"("bill_date", "bill_type");
CREATE INDEX IF NOT EXISTS "profit_sharing_bills_status_idx" ON "profit_sharing_bills"("status");
CREATE INDEX IF NOT EXISTS "profit_sharing_bills_bill_date_idx" ON "profit_sharing_bills"("bill_date");
