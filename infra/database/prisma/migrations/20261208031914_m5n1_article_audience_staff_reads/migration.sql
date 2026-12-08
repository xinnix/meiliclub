-- CreateEnum
CREATE TYPE "ArticleAudience" AS ENUM ('CUSTOMER', 'STAFF', 'BOTH');

-- AlterTable
ALTER TABLE "articles" ADD COLUMN     "audience" "ArticleAudience" NOT NULL DEFAULT 'CUSTOMER';

-- CreateTable
CREATE TABLE "staff_article_reads" (
    "id" TEXT NOT NULL,
    "article_id" TEXT NOT NULL,
    "staff_account_id" TEXT NOT NULL,
    "read_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_article_reads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "staff_article_reads_article_id_idx" ON "staff_article_reads"("article_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_article_reads_article_id_staff_account_id_key" ON "staff_article_reads"("article_id", "staff_account_id");

-- AddForeignKey
ALTER TABLE "staff_article_reads" ADD CONSTRAINT "staff_article_reads_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_article_reads" ADD CONSTRAINT "staff_article_reads_staff_account_id_fkey" FOREIGN KEY ("staff_account_id") REFERENCES "staff_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
