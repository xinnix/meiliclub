-- 订单成交归属快照与分账预留字段（纯数据留底，存量数据零迁移）

-- AlterTable
ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "attribution_store_id" TEXT,
  ADD COLUMN IF NOT EXISTS "store_external_id" INTEGER,
  ADD COLUMN IF NOT EXISTS "dealer_external_id" INTEGER,
  ADD COLUMN IF NOT EXISTS "beautician_external_id" INTEGER,
  ADD COLUMN IF NOT EXISTS "profit_sharable" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "pay_sub_mchid" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "orders_attribution_store_id_idx" ON "orders"("attribution_store_id");
CREATE INDEX IF NOT EXISTS "orders_dealer_external_id_idx" ON "orders"("dealer_external_id");
