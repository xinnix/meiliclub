-- CreateEnum
CREATE TYPE "CopilotTaskSubjectType" AS ENUM ('CONTACT', 'USER', 'TRANSFER', 'RECEIPT', 'RETURN', 'WARNING', 'CONTENT', 'ORDER', 'OTHER');

-- CreateEnum
CREATE TYPE "CopilotTaskOutcome" AS ENUM ('NOT_REACHED', 'CONTACTED', 'INTERESTED', 'REPURCHASED');

-- CreateEnum
CREATE TYPE "CopilotTaskSurface" AS ENUM ('WECOM_SIDEBAR', 'STAFFAPP');

-- CreateEnum
CREATE TYPE "StaffTaskAssignTo" AS ENUM ('STORE', 'EXPERT', 'DEALER', 'HQ');

-- CreateEnum
CREATE TYPE "StaffTaskRuleAction" AS ENUM ('CREATE', 'CLOSE');

-- CreateEnum
CREATE TYPE "ItemcodeEventStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'DEAD_LETTER', 'FAILED');

-- CreateEnum
CREATE TYPE "StaffAgentRunStatus" AS ENUM ('SUCCESS', 'ERROR', 'DEGRADED');

-- CreateEnum
CREATE TYPE "StaffAgentActionStatus" AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'EXECUTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "CopilotTaskType" ADD VALUE 'RECEPTION_PREP';
ALTER TYPE "CopilotTaskType" ADD VALUE 'AFTERSALE_VISIT';
ALTER TYPE "CopilotTaskType" ADD VALUE 'RECEIVE_PENDING';
ALTER TYPE "CopilotTaskType" ADD VALUE 'RECEIVE_AUTO_SOON';
ALTER TYPE "CopilotTaskType" ADD VALUE 'RECEIPT_ABNORMAL';
ALTER TYPE "CopilotTaskType" ADD VALUE 'RETURN_VISIT';
ALTER TYPE "CopilotTaskType" ADD VALUE 'RETURN_ESCALATION';
ALTER TYPE "CopilotTaskType" ADD VALUE 'STOCK_WARNING';
ALTER TYPE "CopilotTaskType" ADD VALUE 'STOCK_MIXED_CHECK';
ALTER TYPE "CopilotTaskType" ADD VALUE 'STAFF_FOLLOW_UP';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "CopilotTaskSourceType" ADD VALUE 'ITEMCODE_EVENT';
ALTER TYPE "CopilotTaskSourceType" ADD VALUE 'MALL_EVENT';
ALTER TYPE "CopilotTaskSourceType" ADD VALUE 'STAFF_MANUAL';

-- AlterEnum
ALTER TYPE "CopilotTaskStatus" ADD VALUE 'CLOSED';

-- AlterTable
ALTER TABLE "copilot_tasks" ADD COLUMN     "action_key" TEXT,
ADD COLUMN     "action_params" JSONB,
ADD COLUMN     "beautician_external_id" INTEGER,
ADD COLUMN     "dealer_external_id" INTEGER,
ADD COLUMN     "dealer_path" JSONB,
ADD COLUMN     "outcome" "CopilotTaskOutcome",
ADD COLUMN     "priority" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "staff_account_id" TEXT,
ADD COLUMN     "store_id" TEXT,
ADD COLUMN     "subject_ref" TEXT,
ADD COLUMN     "subject_type" "CopilotTaskSubjectType" NOT NULL DEFAULT 'CONTACT',
ADD COLUMN     "surface" "CopilotTaskSurface" NOT NULL DEFAULT 'WECOM_SIDEBAR',
ADD COLUMN     "user_id" TEXT,
ALTER COLUMN "contact_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "staff_task_rules" (
    "id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "delay_minutes" INTEGER NOT NULL DEFAULT 0,
    "title_template" TEXT NOT NULL,
    "assign_to" "StaffTaskAssignTo" NOT NULL DEFAULT 'STORE',
    "action" "StaffTaskRuleAction" NOT NULL DEFAULT 'CREATE',
    "task_type" "CopilotTaskType",
    "subject_type" "CopilotTaskSubjectType",
    "close_task_types" JSONB,
    "close_match_key" TEXT,
    "action_key" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_task_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "itemcode_events" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "ItemcodeEventStatus" NOT NULL DEFAULT 'RECEIVED',
    "process_error" TEXT,
    "occurred_at" TIMESTAMP(3),
    "processed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "itemcode_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_agent_runs" (
    "id" TEXT NOT NULL,
    "staff_account_id" TEXT,
    "staff_ext_id" INTEGER,
    "scene_key" TEXT NOT NULL,
    "status" "StaffAgentRunStatus" NOT NULL DEFAULT 'SUCCESS',
    "tool_names" JSONB,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "latency_ms" INTEGER,
    "result_summary" TEXT,
    "error" TEXT,
    "ref_type" TEXT,
    "ref_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_agent_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_agent_actions" (
    "id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "tool_name" TEXT NOT NULL,
    "args" JSONB,
    "status" "StaffAgentActionStatus" NOT NULL DEFAULT 'PENDING',
    "result" TEXT,
    "error" TEXT,
    "confirmed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_agent_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_task_rules_event_type_key" ON "staff_task_rules"("event_type");

-- CreateIndex
CREATE UNIQUE INDEX "itemcode_events_event_id_key" ON "itemcode_events"("event_id");

-- CreateIndex
CREATE INDEX "itemcode_events_type_created_at_idx" ON "itemcode_events"("type", "created_at");

-- CreateIndex
CREATE INDEX "itemcode_events_status_created_at_idx" ON "itemcode_events"("status", "created_at");

-- CreateIndex
CREATE INDEX "staff_agent_runs_staff_account_id_created_at_idx" ON "staff_agent_runs"("staff_account_id", "created_at");

-- CreateIndex
CREATE INDEX "staff_agent_runs_scene_key_created_at_idx" ON "staff_agent_runs"("scene_key", "created_at");

-- CreateIndex
CREATE INDEX "staff_agent_actions_run_id_idx" ON "staff_agent_actions"("run_id");

-- CreateIndex
CREATE INDEX "staff_agent_actions_status_created_at_idx" ON "staff_agent_actions"("status", "created_at");

-- CreateIndex
CREATE INDEX "copilot_tasks_surface_status_trigger_at_idx" ON "copilot_tasks"("surface", "status", "trigger_at");

-- CreateIndex
CREATE INDEX "copilot_tasks_staff_account_id_status_idx" ON "copilot_tasks"("staff_account_id", "status");

-- CreateIndex
CREATE INDEX "copilot_tasks_dealer_external_id_status_idx" ON "copilot_tasks"("dealer_external_id", "status");

-- CreateIndex
CREATE INDEX "copilot_tasks_store_id_status_idx" ON "copilot_tasks"("store_id", "status");

-- CreateIndex
CREATE INDEX "copilot_tasks_subject_type_subject_ref_idx" ON "copilot_tasks"("subject_type", "subject_ref");

-- AddForeignKey
ALTER TABLE "copilot_tasks" ADD CONSTRAINT "copilot_tasks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "copilot_tasks" ADD CONSTRAINT "copilot_tasks_staff_account_id_fkey" FOREIGN KEY ("staff_account_id") REFERENCES "staff_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_agent_runs" ADD CONSTRAINT "staff_agent_runs_staff_account_id_fkey" FOREIGN KEY ("staff_account_id") REFERENCES "staff_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_agent_actions" ADD CONSTRAINT "staff_agent_actions_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "staff_agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

