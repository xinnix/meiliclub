/*
  Warnings:

  - You are about to drop the column `publishedAt` on the `staff_content_receipts` table. All the data in the column will be lost.
  - You are about to drop the column `publishedPlatforms` on the `staff_content_receipts` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "staff_content_receipts" DROP COLUMN "publishedAt",
DROP COLUMN "publishedPlatforms",
ADD COLUMN     "published_at" TIMESTAMP(3),
ADD COLUMN     "published_platforms" JSONB;
