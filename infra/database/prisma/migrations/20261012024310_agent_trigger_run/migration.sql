-- CreateEnum
CREATE TYPE "AgentTriggerAction" AS ENUM ('GENERATE_TASK', 'PROFILE_REFRESH', 'SUMMARY_REPORT');

-- CreateEnum
CREATE TYPE "AgentTriggerSchedule" AS ENUM ('HOURLY', 'DAILY_04', 'DAILY_09', 'DAILY_21');

-- CreateEnum
CREATE TYPE "AgentRunStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED');

-- AlterEnum
ALTER TYPE "CopilotTaskSourceType" ADD VALUE 'AGENT_TRIGGER';

-- CreateTable
CREATE TABLE "agent_triggers" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "action" "AgentTriggerAction" NOT NULL,
    "schedule" "AgentTriggerSchedule" NOT NULL,
    "params" JSONB,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "last_run_at" TIMESTAMP(3),
    "next_run_at" TIMESTAMP(3),
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_triggers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_runs" (
    "id" TEXT NOT NULL,
    "trigger_id" TEXT,
    "action" "AgentTriggerAction" NOT NULL,
    "status" "AgentRunStatus" NOT NULL DEFAULT 'RUNNING',
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "duration_ms" INTEGER,
    "output" JSONB,
    "error" TEXT,

    CONSTRAINT "agent_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_triggers_enabled_next_run_at_idx" ON "agent_triggers"("enabled", "next_run_at");

-- CreateIndex
CREATE INDEX "agent_runs_trigger_id_started_at_idx" ON "agent_runs"("trigger_id", "started_at");

-- CreateIndex
CREATE INDEX "agent_runs_status_started_at_idx" ON "agent_runs"("status", "started_at");

-- AddForeignKey
ALTER TABLE "agent_triggers" ADD CONSTRAINT "agent_triggers_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_triggers" ADD CONSTRAINT "agent_triggers_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_trigger_id_fkey" FOREIGN KEY ("trigger_id") REFERENCES "agent_triggers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
