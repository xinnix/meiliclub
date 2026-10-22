-- CreateEnum
CREATE TYPE "ContentStyleTemplateStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- AlterTable
ALTER TABLE "content_tasks" ADD COLUMN     "styleSnapshot" JSONB,
ADD COLUMN     "style_template_id" TEXT;

-- CreateTable
CREATE TABLE "content_style_templates" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT,
    "description" TEXT,
    "visualTheme" TEXT NOT NULL,
    "textConfig" JSONB NOT NULL,
    "preview_asset_url" TEXT,
    "status" "ContentStyleTemplateStatus" NOT NULL DEFAULT 'ACTIVE',
    "isBuiltin" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "content_style_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "content_style_templates_slug_key" ON "content_style_templates"("slug");

-- CreateIndex
CREATE INDEX "content_style_templates_status_deleted_at_idx" ON "content_style_templates"("status", "deleted_at");

-- AddForeignKey
ALTER TABLE "content_style_templates" ADD CONSTRAINT "content_style_templates_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_style_templates" ADD CONSTRAINT "content_style_templates_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;
