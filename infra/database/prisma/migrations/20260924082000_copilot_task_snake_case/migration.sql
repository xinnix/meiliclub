-- Rename CopilotTask.taskType 列为 snake_case（对齐项目命名规范）
ALTER TABLE "copilot_tasks" RENAME COLUMN "taskType" TO "task_type";

-- 联合唯一索引随列重命名重建
DROP INDEX "copilot_tasks_source_order_id_taskType_key";
CREATE UNIQUE INDEX "copilot_tasks_source_order_id_task_type_key" ON "copilot_tasks"("source_order_id", "task_type");
