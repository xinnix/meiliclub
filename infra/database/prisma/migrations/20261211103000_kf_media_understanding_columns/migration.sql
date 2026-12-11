-- AlterTable
-- CreateEnum
CREATE TYPE "MessageMediaStatus" AS ENUM ('PENDING', 'DOWNLOADING', 'DOWNLOADED', 'UNDERSTOOD', 'FAILED', 'EXPIRED', 'SKIPPED');
ALTER TABLE "conversation_messages" ADD COLUMN     "media_asset_url" TEXT,
ADD COLUMN     "media_status" "MessageMediaStatus",
ADD COLUMN     "media_text" TEXT;

