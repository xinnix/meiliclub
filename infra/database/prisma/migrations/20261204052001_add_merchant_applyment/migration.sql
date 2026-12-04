-- CreateEnum
CREATE TYPE "MerchantOwnerType" AS ENUM ('STORE', 'DEALER');

-- CreateTable
CREATE TABLE "merchants" (
    "id" TEXT NOT NULL,
    "ownerType" "MerchantOwnerType" NOT NULL,
    "store_id" TEXT,
    "dealer_id" TEXT,
    "merchant_shortname" TEXT,
    "service_phone" TEXT,
    "sub_mchid" TEXT,
    "settlement_id" TEXT,
    "apply_state" TEXT,
    "sign_state" TEXT,
    "profit_sharing_status" TEXT NOT NULL DEFAULT 'NONE',
    "active_applyment_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "merchants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "merchant_applyments" (
    "id" TEXT NOT NULL,
    "merchant_id" TEXT NOT NULL,
    "business_code" TEXT NOT NULL,
    "applyment_id" INTEGER,
    "state" TEXT NOT NULL DEFAULT 'DRAFT',
    "state_desc" TEXT,
    "sign_url" TEXT,
    "sub_mchid" TEXT,
    "audit_detail" JSONB,
    "account_validation" JSONB,
    "form" JSONB NOT NULL,
    "media_refs" JSONB,
    "submitted_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "merchant_applyments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "merchants_store_id_key" ON "merchants"("store_id");

-- CreateIndex
CREATE UNIQUE INDEX "merchants_dealer_id_key" ON "merchants"("dealer_id");

-- CreateIndex
CREATE UNIQUE INDEX "merchant_applyments_business_code_key" ON "merchant_applyments"("business_code");

-- CreateIndex
CREATE INDEX "merchant_applyments_merchant_id_idx" ON "merchant_applyments"("merchant_id");

-- CreateIndex
CREATE INDEX "merchant_applyments_state_idx" ON "merchant_applyments"("state");

-- AddForeignKey
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_dealer_id_fkey" FOREIGN KEY ("dealer_id") REFERENCES "channel_dealers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "merchant_applyments" ADD CONSTRAINT "merchant_applyments_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
