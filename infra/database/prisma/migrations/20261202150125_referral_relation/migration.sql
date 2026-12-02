-- AlterTable
ALTER TABLE "users" ADD COLUMN     "referral_code" TEXT;

-- CreateTable
CREATE TABLE "referral_relations" (
    "id" TEXT NOT NULL,
    "referrer_id" TEXT NOT NULL,
    "referee_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'BOUND',
    "bound_source" TEXT NOT NULL DEFAULT 'SHARE_PRODUCT',
    "reject_reason" TEXT,
    "first_order_id" TEXT,
    "first_order_no" TEXT,
    "rewarded_at" TIMESTAMP(3),
    "referee_phone" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "referral_relations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "referral_relations_referee_id_key" ON "referral_relations"("referee_id");

-- CreateIndex
CREATE INDEX "referral_relations_referrer_id_status_idx" ON "referral_relations"("referrer_id", "status");

-- CreateIndex
CREATE INDEX "referral_relations_status_created_at_idx" ON "referral_relations"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "users_referral_code_key" ON "users"("referral_code");

-- AddForeignKey
ALTER TABLE "referral_relations" ADD CONSTRAINT "referral_relations_referrer_id_fkey" FOREIGN KEY ("referrer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral_relations" ADD CONSTRAINT "referral_relations_referee_id_fkey" FOREIGN KEY ("referee_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

