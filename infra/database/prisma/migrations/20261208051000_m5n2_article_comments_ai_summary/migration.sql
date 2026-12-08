-- CreateEnum
CREATE TYPE "ArticleCommentAuthorType" AS ENUM ('USER', 'STAFF', 'ADMIN_OFFICIAL');

-- CreateEnum
CREATE TYPE "ArticleCommentStatus" AS ENUM ('VISIBLE', 'HIDDEN');

-- CreateEnum
CREATE TYPE "ArticleCommentIdentityType" AS ENUM ('USER', 'STAFF');

-- AlterTable
ALTER TABLE "articles" ADD COLUMN     "ai_summary" JSONB;

-- CreateTable
CREATE TABLE "article_comments" (
    "id" TEXT NOT NULL,
    "article_id" TEXT NOT NULL,
    "authorType" "ArticleCommentAuthorType" NOT NULL,
    "author_id" TEXT NOT NULL,
    "author_name" TEXT NOT NULL,
    "author_role" TEXT,
    "store_name" TEXT,
    "content" TEXT NOT NULL,
    "status" "ArticleCommentStatus" NOT NULL DEFAULT 'VISIBLE',
    "likes_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "article_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "article_comment_likes" (
    "id" TEXT NOT NULL,
    "comment_id" TEXT NOT NULL,
    "identityType" "ArticleCommentIdentityType" NOT NULL,
    "identity_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "article_comment_likes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "article_comments_article_id_status_idx" ON "article_comments"("article_id", "status");

-- CreateIndex
CREATE INDEX "article_comments_authorType_author_id_idx" ON "article_comments"("authorType", "author_id");

-- CreateIndex
CREATE INDEX "article_comment_likes_identityType_identity_id_idx" ON "article_comment_likes"("identityType", "identity_id");

-- CreateIndex
CREATE UNIQUE INDEX "article_comment_likes_comment_id_identityType_identity_id_key" ON "article_comment_likes"("comment_id", "identityType", "identity_id");

-- AddForeignKey
ALTER TABLE "article_comments" ADD CONSTRAINT "article_comments_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "article_comment_likes" ADD CONSTRAINT "article_comment_likes_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "article_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

