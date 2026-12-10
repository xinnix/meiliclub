-- AlterEnum
ALTER TYPE "AgentTriggerAction" ADD VALUE 'STORE_HEALTH_SNAPSHOT';

-- CreateTable
CREATE TABLE "store_health_snapshots" (
    "id" TEXT NOT NULL,
    "store_external_id" INTEGER NOT NULL,
    "dealer_external_id" INTEGER,
    "store_name" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "fiveScores" JSONB NOT NULL,
    "total_score" DOUBLE PRECISION,
    "grade" TEXT NOT NULL,
    "metrics" JSONB NOT NULL,
    "missing_metrics" JSONB NOT NULL,
    "computed_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_health_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "store_health_snapshots_date_idx" ON "store_health_snapshots"("date");

-- CreateIndex
CREATE INDEX "store_health_snapshots_dealer_external_id_date_idx" ON "store_health_snapshots"("dealer_external_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "store_health_snapshots_store_external_id_date_key" ON "store_health_snapshots"("store_external_id", "date");

