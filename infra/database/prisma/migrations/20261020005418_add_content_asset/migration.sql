-- CreateEnum
CREATE TYPE "ContentAssetType" AS ENUM ('IMAGE', 'VIDEO', 'DOC');

-- CreateEnum
CREATE TYPE "ContentAssetSource" AS ENUM ('UPLOAD', 'GENERATED', 'PRODUCT');

-- CreateEnum
CREATE TYPE "ContentAssetStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- AlterTable
ALTER TABLE "knowledge_nodes" ADD COLUMN     "asset_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "content_assets" (
    "id" TEXT NOT NULL,
    "type" "ContentAssetType" NOT NULL,
    "source" "ContentAssetSource" NOT NULL DEFAULT 'UPLOAD',
    "asset_url" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "caption" TEXT,
    "owner_type" TEXT,
    "owner_id" TEXT,
    "status" "ContentAssetStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "content_assets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "content_assets_type_status_idx" ON "content_assets"("type", "status");

-- CreateIndex
CREATE INDEX "content_assets_owner_type_owner_id_idx" ON "content_assets"("owner_type", "owner_id");

-- CreateIndex
CREATE INDEX "content_assets_deleted_at_idx" ON "content_assets"("deleted_at");

-- AddForeignKey
ALTER TABLE "content_assets" ADD CONSTRAINT "content_assets_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_assets" ADD CONSTRAINT "content_assets_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;
