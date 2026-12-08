-- CreateEnum
CREATE TYPE "StaffContentReceiptStatus" AS ENUM ('ALLOCATED', 'REMIXED', 'PUBLISHED');

-- AlterTable
ALTER TABLE "content_tasks" ADD COLUMN     "staff_account_id" TEXT,
ADD COLUMN     "staff_dealer_external_id" INTEGER,
ADD COLUMN     "staff_dealer_path" JSONB,
ADD COLUMN     "staff_dispatched_at" TIMESTAMP(3),
ADD COLUMN     "staff_store_id" INTEGER;

-- CreateTable
CREATE TABLE "staff_content_receipts" (
    "id" TEXT NOT NULL,
    "content_task_id" TEXT NOT NULL,
    "staff_account_id" TEXT NOT NULL,
    "status" "StaffContentReceiptStatus" NOT NULL DEFAULT 'ALLOCATED',
    "remix" JSONB,
    "publishedPlatforms" JSONB,
    "publishedAt" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_content_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "staff_content_receipts_staff_account_id_status_idx" ON "staff_content_receipts"("staff_account_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "staff_content_receipts_content_task_id_staff_account_id_key" ON "staff_content_receipts"("content_task_id", "staff_account_id");

-- CreateIndex
CREATE INDEX "content_tasks_staff_dealer_external_id_idx" ON "content_tasks"("staff_dealer_external_id");

-- CreateIndex
CREATE INDEX "content_tasks_staff_store_id_idx" ON "content_tasks"("staff_store_id");

-- CreateIndex
CREATE INDEX "content_tasks_staff_account_id_idx" ON "content_tasks"("staff_account_id");

-- AddForeignKey
ALTER TABLE "content_tasks" ADD CONSTRAINT "content_tasks_staff_account_id_fkey" FOREIGN KEY ("staff_account_id") REFERENCES "staff_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_content_receipts" ADD CONSTRAINT "staff_content_receipts_content_task_id_fkey" FOREIGN KEY ("content_task_id") REFERENCES "content_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_content_receipts" ADD CONSTRAINT "staff_content_receipts_staff_account_id_fkey" FOREIGN KEY ("staff_account_id") REFERENCES "staff_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
