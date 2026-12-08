-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "CopilotTaskType" ADD VALUE 'NEW_CUSTOMER_VISIT';
ALTER TYPE "CopilotTaskType" ADD VALUE 'REPURCHASE_REMIND';
ALTER TYPE "CopilotTaskType" ADD VALUE 'PERFORMANCE_VISIT';
ALTER TYPE "CopilotTaskType" ADD VALUE 'PERFORMANCE_DEADLINE';
ALTER TYPE "CopilotTaskType" ADD VALUE 'SKIN_TEST_VISIT';
ALTER TYPE "CopilotTaskType" ADD VALUE 'SHIPMENT_FOLLOWUP';

-- AlterEnum
ALTER TYPE "StaffTaskAssignTo" ADD VALUE 'GUIDE';

-- DropIndex
DROP INDEX "staff_task_rules_event_type_key";

-- CreateIndex
CREATE UNIQUE INDEX "staff_task_rules_event_type_task_type_key" ON "staff_task_rules"("event_type", "task_type");

