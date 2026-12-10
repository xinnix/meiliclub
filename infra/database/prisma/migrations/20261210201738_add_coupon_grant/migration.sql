-- CreateTable
CREATE TABLE "coupon_grants" (
    "id" TEXT NOT NULL,
    "coupon_id" TEXT NOT NULL,
    "owner_user_id" TEXT,
    "source_channel" TEXT NOT NULL,
    "touch_status" TEXT NOT NULL DEFAULT 'PENDING',
    "displayed_at" TIMESTAMP(3),
    "display_count" INTEGER NOT NULL DEFAULT 0,
    "notified_at" TIMESTAMP(3),
    "claimed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "coupon_grants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "coupon_grants_coupon_id_key" ON "coupon_grants"("coupon_id");

-- CreateIndex
CREATE INDEX "coupon_grants_owner_user_id_touch_status_idx" ON "coupon_grants"("owner_user_id", "touch_status");

-- AddForeignKey
ALTER TABLE "coupon_grants" ADD CONSTRAINT "coupon_grants_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_grants" ADD CONSTRAINT "coupon_grants_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

