-- CreateEnum
CREATE TYPE "KnowledgeDocStatus" AS ENUM ('UPLOADED', 'PARSING', 'EXTRACTING', 'PARTIAL', 'DONE', 'FAILED');

-- AlterTable
ALTER TABLE "knowledge_nodes" ADD COLUMN     "confidence" DOUBLE PRECISION,
ADD COLUMN     "doc_id" TEXT;

-- CreateTable
CREATE TABLE "knowledge_docs" (
    "id" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "assetUrl" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "fileHash" TEXT NOT NULL,
    "status" "KnowledgeDocStatus" NOT NULL DEFAULT 'UPLOADED',
    "parseError" TEXT,
    "extractError" TEXT,
    "parsedText" TEXT,
    "segmentCount" INTEGER NOT NULL DEFAULT 0,
    "segmentStats" JSONB,
    "extractedCount" INTEGER NOT NULL DEFAULT 0,
    "publishedCount" INTEGER NOT NULL DEFAULT 0,
    "draftCount" INTEGER NOT NULL DEFAULT 0,
    "truncated" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "knowledge_docs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "knowledge_docs_status_idx" ON "knowledge_docs"("status");

-- CreateIndex
CREATE INDEX "knowledge_docs_fileHash_idx" ON "knowledge_docs"("fileHash");

-- CreateIndex
CREATE INDEX "knowledge_docs_deleted_at_idx" ON "knowledge_docs"("deleted_at");

-- CreateIndex
CREATE INDEX "knowledge_nodes_doc_id_idx" ON "knowledge_nodes"("doc_id");

-- AddForeignKey
ALTER TABLE "knowledge_docs" ADD CONSTRAINT "knowledge_docs_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_docs" ADD CONSTRAINT "knowledge_docs_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;
