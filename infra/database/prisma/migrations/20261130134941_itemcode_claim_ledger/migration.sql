-- CreateEnum
CREATE TYPE "ItemcodeClaimStatus" AS ENUM ('PENDING', 'POSTED', 'FAILED', 'REVOKED');

-- CreateEnum
CREATE TYPE "ItemcodeInboxStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'FAILED');

-- CreateTable
CREATE TABLE "itemcode_claim_ledger" (
    "id" TEXT NOT NULL,
    "claim_request_id" TEXT NOT NULL,
    "claim_id" TEXT,
    "code" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "status" "ItemcodeClaimStatus" NOT NULL DEFAULT 'PENDING',
    "points" INTEGER,
    "brand_id" INTEGER,
    "expert_bonus" JSONB,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "posted_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "revoke_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "itemcode_claim_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "itemcode_inbox_events" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "ItemcodeInboxStatus" NOT NULL DEFAULT 'RECEIVED',
    "process_error" TEXT,
    "processed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "itemcode_inbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "itemcode_claim_ledger_claim_request_id_key" ON "itemcode_claim_ledger"("claim_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "itemcode_claim_ledger_claim_id_key" ON "itemcode_claim_ledger"("claim_id");

-- CreateIndex
CREATE INDEX "itemcode_claim_ledger_userId_idx" ON "itemcode_claim_ledger"("userId");

-- CreateIndex
CREATE INDEX "itemcode_claim_ledger_status_idx" ON "itemcode_claim_ledger"("status");

-- CreateIndex
CREATE UNIQUE INDEX "itemcode_inbox_events_event_id_key" ON "itemcode_inbox_events"("event_id");
