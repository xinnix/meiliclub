-- CreateEnum
CREATE TYPE "CopilotTaskType" AS ENUM ('REPURCHASE');

-- CreateEnum
CREATE TYPE "CopilotTaskStatus" AS ENUM ('PENDING', 'DONE', 'DISMISSED', 'EXPIRED');

-- CreateTable
CREATE TABLE "copilot_tasks" (
    "id" TEXT NOT NULL,
    "contact_id" TEXT NOT NULL,
    "assignee_id" TEXT,
    "taskType" "CopilotTaskType" NOT NULL DEFAULT 'REPURCHASE',
    "status" "CopilotTaskStatus" NOT NULL DEFAULT 'PENDING',
    "source_order_id" TEXT,
    "payload" JSONB,
    "trigger_at" TIMESTAMP(3) NOT NULL,
    "done_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "copilot_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "copilot_tasks_status_trigger_at_idx" ON "copilot_tasks"("status", "trigger_at");

-- CreateIndex
CREATE INDEX "copilot_tasks_contact_id_idx" ON "copilot_tasks"("contact_id");

-- CreateIndex
CREATE UNIQUE INDEX "copilot_tasks_source_order_id_taskType_key" ON "copilot_tasks"("source_order_id", "taskType");

-- AddForeignKey
ALTER TABLE "copilot_tasks" ADD CONSTRAINT "copilot_tasks_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "copilot_tasks" ADD CONSTRAINT "copilot_tasks_source_order_id_fkey" FOREIGN KEY ("source_order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
