-- CreateEnum
CREATE TYPE "ArticleDisplayType" AS ENUM ('NORMAL', 'BANNER', 'POPUP');

-- AlterTable
ALTER TABLE "articles" ADD COLUMN     "display_type" "ArticleDisplayType" NOT NULL DEFAULT 'NORMAL';

-- CreateIndex
CREATE INDEX "articles_display_type_idx" ON "articles"("display_type");
