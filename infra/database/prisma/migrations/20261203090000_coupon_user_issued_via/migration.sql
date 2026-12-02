-- DropForeignKey
ALTER TABLE "coupons" DROP CONSTRAINT "coupons_contact_id_fkey";

-- AlterTable
ALTER TABLE "coupons" ADD COLUMN     "issuedVia" TEXT NOT NULL DEFAULT 'SIDEBAR',
ADD COLUMN     "user_id" TEXT,
ALTER COLUMN "contact_id" DROP NOT NULL,
ALTER COLUMN "issued_by_member_userid" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "coupons_user_id_status_idx" ON "coupons"("user_id", "status");

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

