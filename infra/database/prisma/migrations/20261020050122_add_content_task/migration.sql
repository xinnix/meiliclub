-- CreateEnum
CREATE TYPE "ContentTaskChannel" AS ENUM ('WECOM_MOMENT', 'XIAOHONGSHU', 'DOUYIN', 'GENERIC');

-- CreateEnum
CREATE TYPE "ContentTaskContentType" AS ENUM ('COPY', 'CAROUSEL', 'SCRIPT');

-- CreateEnum
CREATE TYPE "ContentTaskStatus" AS ENUM ('DRAFT', 'GENERATING', 'READY', 'DISTRIBUTING', 'DISTRIBUTED', 'EXPORTED', 'FAILED');

-- CreateTable
CREATE TABLE "content_tasks" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "channel" "ContentTaskChannel" NOT NULL,
    "contentType" "ContentTaskContentType" NOT NULL DEFAULT 'COPY',
    "status" "ContentTaskStatus" NOT NULL DEFAULT 'DRAFT',
    "brief" TEXT NOT NULL,
    "product_id" TEXT,
    "output" JSONB,
    "compliance" JSONB,
    "assetIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "generatedAssetIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "assignee_id" TEXT,
    "source_type" TEXT,
    "source_id" TEXT,
    "publishRef" JSONB,
    "failReason" TEXT,
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "content_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "content_tasks_channel_status_idx" ON "content_tasks"("channel", "status");

-- CreateIndex
CREATE INDEX "content_tasks_deleted_at_idx" ON "content_tasks"("deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "content_tasks_source_type_source_id_key" ON "content_tasks"("source_type", "source_id");

-- AddForeignKey
ALTER TABLE "content_tasks" ADD CONSTRAINT "content_tasks_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_tasks" ADD CONSTRAINT "content_tasks_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_tasks" ADD CONSTRAINT "content_tasks_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;
