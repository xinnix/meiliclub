-- CreateEnum
CREATE TYPE "OrderFulfillType" AS ENUM ('MAIL', 'STORE_VISIT');

-- CreateEnum
CREATE TYPE "CouponKind" AS ENUM ('REDEEM', 'STORE_VISIT');

-- CreateEnum
CREATE TYPE "CouponStoreScopeType" AS ENUM ('ALL', 'LIST');

-- CreateEnum
CREATE TYPE "StoreSettlementSource" AS ENUM ('STORE_COUPON_FULFILL');

-- CreateEnum
CREATE TYPE "StoreSettlementStatus" AS ENUM ('PENDING');

-- AlterEnum
ALTER TYPE "OrderSource" ADD VALUE 'STORE_COUPON';

-- AlterTable
ALTER TABLE "coupon_templates" ADD COLUMN     "display_price_fen" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "kind" "CouponKind" NOT NULL DEFAULT 'REDEEM',
ADD COLUMN     "per_user_limit" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "store_scope_ids" JSONB,
ADD COLUMN     "store_scope_type" "CouponStoreScopeType" NOT NULL DEFAULT 'ALL',
ADD COLUMN     "store_settlement_fen" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "coupons" ADD COLUMN     "claimed_store_id" TEXT,
ADD COLUMN     "fulfill_order_id" TEXT;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "discount_coupon_id" TEXT,
ADD COLUMN     "discount_fen" INTEGER,
ADD COLUMN     "fulfill_type" "OrderFulfillType" NOT NULL DEFAULT 'MAIL',
ADD COLUMN     "original_amount_fen" INTEGER;

-- CreateTable
CREATE TABLE "store_settlement_records" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "store_staff_id" TEXT,
    "coupon_id" TEXT NOT NULL,
    "amount_fen" INTEGER NOT NULL,
    "source" "StoreSettlementSource" NOT NULL DEFAULT 'STORE_COUPON_FULFILL',
    "status" "StoreSettlementStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_settlement_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "store_settlement_records_order_id_key" ON "store_settlement_records"("order_id");

-- CreateIndex
CREATE INDEX "store_settlement_records_store_id_status_idx" ON "store_settlement_records"("store_id", "status");

-- CreateIndex
CREATE INDEX "store_settlement_records_coupon_id_idx" ON "store_settlement_records"("coupon_id");

-- CreateIndex
CREATE INDEX "coupon_templates_kind_idx" ON "coupon_templates"("kind");

-- CreateIndex
CREATE INDEX "coupons_claimed_store_id_idx" ON "coupons"("claimed_store_id");

-- CreateIndex
CREATE INDEX "coupons_fulfill_order_id_idx" ON "coupons"("fulfill_order_id");

-- CreateIndex
CREATE INDEX "orders_discount_coupon_id_idx" ON "orders"("discount_coupon_id");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_discount_coupon_id_fkey" FOREIGN KEY ("discount_coupon_id") REFERENCES "coupons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_claimed_store_id_fkey" FOREIGN KEY ("claimed_store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_settlement_records" ADD CONSTRAINT "store_settlement_records_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_settlement_records" ADD CONSTRAINT "store_settlement_records_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_settlement_records" ADD CONSTRAINT "store_settlement_records_store_staff_id_fkey" FOREIGN KEY ("store_staff_id") REFERENCES "channel_store_staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_settlement_records" ADD CONSTRAINT "store_settlement_records_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
