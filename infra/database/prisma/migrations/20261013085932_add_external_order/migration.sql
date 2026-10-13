-- CreateEnum
CREATE TYPE "ExternalOrderPlatform" AS ENUM ('DOUYIN', 'TMALL');

-- CreateEnum
CREATE TYPE "ExternalOrderStatus" AS ENUM ('PENDING', 'REDEEMED');

-- CreateTable
CREATE TABLE "external_orders" (
    "id" TEXT NOT NULL,
    "platform" "ExternalOrderPlatform" NOT NULL DEFAULT 'DOUYIN',
    "external_order_no" TEXT NOT NULL,
    "parent_external_order_no" TEXT NOT NULL,
    "status" "ExternalOrderStatus" NOT NULL DEFAULT 'PENDING',
    "buyer_phone" TEXT,
    "phone_masked" BOOLEAN NOT NULL DEFAULT false,
    "buyer_nickname" TEXT,
    "sku_code" TEXT,
    "sku_name" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "paid_amount_fen" INTEGER NOT NULL,
    "ordered_at" TIMESTAMP(3),
    "redeemed_by_user_id" TEXT,
    "redeemed_at" TIMESTAMP(3),
    "points_awarded" INTEGER NOT NULL DEFAULT 0,
    "redeemMethod" TEXT,
    "imported_by_id" TEXT,
    "import_batch_no" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "external_orders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "external_orders_parent_external_order_no_idx" ON "external_orders"("parent_external_order_no");

-- CreateIndex
CREATE INDEX "external_orders_status_idx" ON "external_orders"("status");

-- CreateIndex
CREATE INDEX "external_orders_buyer_phone_idx" ON "external_orders"("buyer_phone");

-- CreateIndex
CREATE INDEX "external_orders_redeemed_by_user_id_idx" ON "external_orders"("redeemed_by_user_id");

-- CreateIndex
CREATE INDEX "external_orders_import_batch_no_idx" ON "external_orders"("import_batch_no");

-- CreateIndex
CREATE UNIQUE INDEX "external_orders_platform_external_order_no_key" ON "external_orders"("platform", "external_order_no");

-- CreateIndex
CREATE INDEX "users_phone_idx" ON "users"("phone");

-- AddForeignKey
ALTER TABLE "external_orders" ADD CONSTRAINT "external_orders_redeemed_by_user_id_fkey" FOREIGN KEY ("redeemed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
