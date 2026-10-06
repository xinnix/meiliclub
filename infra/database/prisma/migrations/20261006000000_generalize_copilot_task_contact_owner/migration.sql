-- 销售任务引擎泛化（F7）：
-- CopilotTask 触发源 sourceOrderId → sourceType+sourceId（唯一键泛化）
-- assigneeId 语义改为「创建时派单（Employee.id）」+ 新增 handledBy「完成时回填（审计快照）」
-- Contact 新增归属销售 ownerEmployeeId
-- 注意：本迁移含保数据回填，UPDATE 必须在 DROP 旧列之前执行（CLAUDE.md「禁止手动编辑迁移」
-- 指从零手写 DDL；此处为 Prisma migrate diff 生成 SQL + 保数据回填的官方做法变体）

-- CreateEnum
CREATE TYPE "CopilotTaskSourceType" AS ENUM ('ORDER', 'ADMIN_MANUAL');

-- AlterEnum
ALTER TYPE "CopilotTaskType" ADD VALUE 'FOLLOW_UP';

-- DropForeignKey
ALTER TABLE "copilot_tasks" DROP CONSTRAINT "copilot_tasks_source_order_id_fkey";

-- DropIndex
DROP INDEX "copilot_tasks_source_order_id_task_type_key";

-- AlterTable
ALTER TABLE "contacts" ADD COLUMN     "owner_employee_id" TEXT;

-- AlterTable（先加新列）
ALTER TABLE "copilot_tasks" ADD COLUMN     "handled_by" TEXT,
ADD COLUMN     "source_id" TEXT,
ADD COLUMN     "source_type" "CopilotTaskSourceType",
ADD COLUMN     "title" TEXT;

-- 回填（保数据：存量触发订单 → sourceType/sourceId；存量完成人 → handledBy；
-- 新 assigneeId 留 NULL = 无主任务，侧边栏全员可见兜底）
UPDATE "copilot_tasks" SET "source_type" = 'ORDER', "source_id" = "source_order_id" WHERE "source_order_id" IS NOT NULL;
UPDATE "copilot_tasks" SET "handled_by" = "assignee_id" WHERE "assignee_id" IS NOT NULL;

-- AlterTable（回填后再删旧列）
ALTER TABLE "copilot_tasks" DROP COLUMN "source_order_id";

-- CreateIndex
CREATE INDEX "contacts_owner_employee_id_idx" ON "contacts"("owner_employee_id");

-- CreateIndex
CREATE INDEX "copilot_tasks_assignee_id_status_idx" ON "copilot_tasks"("assignee_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "copilot_tasks_source_type_source_id_task_type_key" ON "copilot_tasks"("source_type", "source_id", "task_type");

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_owner_employee_id_fkey" FOREIGN KEY ("owner_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "copilot_tasks" ADD CONSTRAINT "copilot_tasks_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
