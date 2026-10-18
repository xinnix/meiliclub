-- AlterTable
ALTER TABLE "agent_profiles" ADD COLUMN     "styleProfile" JSONB;

-- CreateTable
CREATE TABLE "style_training_batches" (
    "id" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "fileName" TEXT,
    "rawContent" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "parsedPairs" JSONB NOT NULL DEFAULT '[]',
    "stats" JSONB,
    "styleProfileDraft" JSONB,
    "analysis_started_at" TIMESTAMP(3),
    "analysisError" TEXT,
    "style_profile_applied" JSONB,
    "applied_at" TIMESTAMP(3),
    "applied_by_id" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "style_training_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "style_examples" (
    "id" TEXT NOT NULL,
    "batch_id" TEXT NOT NULL,
    "sceneTag" TEXT NOT NULL DEFAULT 'OTHER',
    "customerMsg" TEXT NOT NULL,
    "servicerReply" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "style_examples_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "style_training_batches_status_idx" ON "style_training_batches"("status");

-- CreateIndex
CREATE INDEX "style_training_batches_created_at_idx" ON "style_training_batches"("created_at");

-- CreateIndex
CREATE INDEX "style_examples_status_idx" ON "style_examples"("status");

-- CreateIndex
CREATE INDEX "style_examples_batch_id_idx" ON "style_examples"("batch_id");

-- AddForeignKey
ALTER TABLE "style_training_batches" ADD CONSTRAINT "style_training_batches_applied_by_id_fkey" FOREIGN KEY ("applied_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "style_training_batches" ADD CONSTRAINT "style_training_batches_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "style_examples" ADD CONSTRAINT "style_examples_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "style_training_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
