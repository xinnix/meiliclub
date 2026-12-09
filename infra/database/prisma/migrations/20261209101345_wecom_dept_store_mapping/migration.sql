-- M1: 企微部门树缓存（wecom_departments）+ 员工部门归属（employees.wecom_dept_id）
-- 生成方式：共享库并发下 migrate dev 会撞其他 worktree 已应用的迁移并要求 reset（禁止），
-- 改用 migrate diff(from-migrations → to-schema) 生成纯增量 + migrate deploy 应用
-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "wecom_dept_id" INTEGER;

-- CreateTable
CREATE TABLE "wecom_departments" (
    "id" TEXT NOT NULL,
    "dept_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "parent_id" INTEGER,
    "order" INTEGER NOT NULL DEFAULT 0,
    "store_id" TEXT,
    "synced_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wecom_departments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "wecom_departments_dept_id_key" ON "wecom_departments"("dept_id");

-- CreateIndex
CREATE INDEX "wecom_departments_store_id_idx" ON "wecom_departments"("store_id");

-- CreateIndex
CREATE INDEX "employees_wecom_dept_id_idx" ON "employees"("wecom_dept_id");

