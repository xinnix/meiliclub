-- AlterEnum
ALTER TYPE "AgentTriggerSchedule" ADD VALUE 'ON_EVENT';

-- AlterTable
ALTER TABLE "agent_triggers" ADD COLUMN     "event_type" TEXT;

-- CreateTable
CREATE TABLE "events" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "contact_id" TEXT,
    "user_id" TEXT,
    "external_user_id" TEXT,
    "session_id" TEXT,
    "source" TEXT NOT NULL,
    "payload" JSONB,
    "dedupe_key" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "events_dedupe_key_key" ON "events"("dedupe_key");

-- CreateIndex
CREATE INDEX "events_contact_id_occurred_at_idx" ON "events"("contact_id", "occurred_at");

-- CreateIndex
CREATE INDEX "events_user_id_occurred_at_idx" ON "events"("user_id", "occurred_at");

-- CreateIndex
CREATE INDEX "events_type_occurred_at_idx" ON "events"("type", "occurred_at");

-- CreateIndex
CREATE INDEX "events_occurred_at_idx" ON "events"("occurred_at");
