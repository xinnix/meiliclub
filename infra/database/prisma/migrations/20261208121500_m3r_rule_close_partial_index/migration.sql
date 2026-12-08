-- M3-R：CLOSE 规则 taskType 为 NULL。Postgres 复合唯一索引 (event_type, task_type)
-- 对 NULL 不去重（NULL != NULL），补一条 partial 唯一索引保证同事件至多一条 CLOSE 规则行。

CREATE UNIQUE INDEX "staff_task_rules_event_type_close_key"
  ON "staff_task_rules"("event_type")
  WHERE "task_type" IS NULL;
