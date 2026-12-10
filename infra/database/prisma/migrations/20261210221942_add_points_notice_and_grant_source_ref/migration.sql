-- AlterTable
ALTER TABLE "coupon_grants" ADD COLUMN     "source_ref" TEXT;

-- CreateTable
CREATE TABLE "points_notices" (
    "id" TEXT NOT NULL,
    "ledger_id" TEXT NOT NULL,
    "owner_user_id" TEXT NOT NULL,
    "touch_status" TEXT NOT NULL DEFAULT 'PENDING',
    "displayed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "points_notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "points_notices_ledger_id_key" ON "points_notices"("ledger_id");

-- AddForeignKey
ALTER TABLE "points_notices" ADD CONSTRAINT "points_notices_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "points_ledgers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "points_notices" ADD CONSTRAINT "points_notices_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
