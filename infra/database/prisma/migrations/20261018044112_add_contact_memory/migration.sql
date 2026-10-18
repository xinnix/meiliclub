-- CreateEnum
CREATE TYPE "ContactMemoryType" AS ENUM ('PREFERENCE', 'TABOO', 'CYCLE', 'HISTORY', 'CONTEXT', 'AUTHORIZATION');

-- CreateEnum
CREATE TYPE "ContactMemoryStatus" AS ENUM ('ACTIVE', 'NEEDS_REVIEW', 'SUPERSEDED', 'RETIRED');

-- CreateTable
CREATE TABLE "contact_memories" (
    "id" TEXT NOT NULL,
    "contact_id" TEXT NOT NULL,
    "type" "ContactMemoryType" NOT NULL,
    "subject" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "status" "ContactMemoryStatus" NOT NULL DEFAULT 'ACTIVE',
    "note" TEXT,
    "source_type" TEXT NOT NULL,
    "source_ref" TEXT,
    "source_excerpt" TEXT,
    "source_run_at" TIMESTAMP(3),
    "stable_key" TEXT NOT NULL,
    "locked_at" TIMESTAMP(3),
    "confirmed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "contact_memories_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "contact_memories_contact_id_status_idx" ON "contact_memories"("contact_id", "status");

-- CreateIndex
CREATE INDEX "contact_memories_status_idx" ON "contact_memories"("status");

-- CreateIndex
CREATE UNIQUE INDEX "contact_memories_contact_id_stable_key_key" ON "contact_memories"("contact_id", "stable_key");

-- AddForeignKey
ALTER TABLE "contact_memories" ADD CONSTRAINT "contact_memories_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
