-- AlterTable
ALTER TABLE "moment_drafts" ADD COLUMN     "interactions" JSONB,
ADD COLUMN     "interactions_synced_at" TIMESTAMP(3),
ADD COLUMN     "publishStatus" JSONB,
ADD COLUMN     "publish_synced_at" TIMESTAMP(3);
