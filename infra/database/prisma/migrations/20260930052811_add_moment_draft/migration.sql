-- CreateEnum
CREATE TYPE "MomentDraftStatus" AS ENUM ('DRAFT', 'SUBMITTING', 'SUBMITTED', 'TASK_CREATED', 'FAILED');

-- CreateTable
CREATE TABLE "moment_drafts" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "images" JSONB NOT NULL DEFAULT '[]',
    "purpose" TEXT,
    "product_id" TEXT,
    "receiverUserids" JSONB NOT NULL DEFAULT '[]',
    "status" "MomentDraftStatus" NOT NULL DEFAULT 'DRAFT',
    "job_id" TEXT,
    "moment_id" TEXT,
    "invalidSenders" JSONB,
    "publishError" TEXT,
    "task_created_at" TIMESTAMP(3),
    "submitted_at" TIMESTAMP(3),
    "synced_at" TIMESTAMP(3),
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "moment_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "moment_drafts_status_idx" ON "moment_drafts"("status");

-- CreateIndex
CREATE INDEX "moment_drafts_deleted_at_idx" ON "moment_drafts"("deleted_at");

-- AddForeignKey
ALTER TABLE "moment_drafts" ADD CONSTRAINT "moment_drafts_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moment_drafts" ADD CONSTRAINT "moment_drafts_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;
