-- DropForeignKey
ALTER TABLE "points_ledgers" DROP CONSTRAINT "points_ledgers_contact_id_fkey";

-- DropIndex
DROP INDEX "points_ledgers_contact_id_idx";

-- AlterTable
ALTER TABLE "contacts" DROP COLUMN "points_balance";

-- AlterTable
ALTER TABLE "points_ledgers" DROP COLUMN "contact_id",
DROP COLUMN "ref_user_id",
ADD COLUMN     "user_id" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "points_balance" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "total_paid_fen" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "points_ledgers_user_id_idx" ON "points_ledgers"("user_id");

-- AddForeignKey
ALTER TABLE "points_ledgers" ADD CONSTRAINT "points_ledgers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
