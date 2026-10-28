-- 专属顾问分配（advisor-assignment-plan Phase A+B，一次迁移）

-- 1) LiveCode：新增 scene（1=在小程序中联系 / 2=二维码），qrUrl 放开可空
--    scene=1 的 add_contact_way 不返回 qr_code，属正常路径而非失败
ALTER TABLE "live_codes" ADD COLUMN     "scene" INTEGER NOT NULL DEFAULT 2;
ALTER TABLE "live_codes" ALTER COLUMN "qr_url" DROP NOT NULL;

-- 2) Employee：插件 config_id（scene=1 的 plugid）+ 承接上限 + 接新客开关
ALTER TABLE "employees" ADD COLUMN     "plugin_config_id" TEXT;
ALTER TABLE "employees" ADD COLUMN     "max_active_customers" INTEGER;
ALTER TABLE "employees" ADD COLUMN     "accepting_new" BOOLEAN NOT NULL DEFAULT true;

-- 3) 新枚举
CREATE TYPE "AdvisorSubjectType" AS ENUM ('USER', 'ANON');
CREATE TYPE "AdvisorAssignmentStatus" AS ENUM ('ACTIVE', 'REPLACED', 'REVOKED');
CREATE TYPE "AdvisorAssignSource" AS ENUM ('STAFF_PAGE', 'REDEEM', 'MALL', 'KF_UPGRADE', 'USER_ROTATE', 'ADMIN');

-- 4) 分配单表
CREATE TABLE "advisor_assignments" (
    "id" TEXT NOT NULL,
    "subject_type" "AdvisorSubjectType" NOT NULL,
    "subject_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "status" "AdvisorAssignmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "source" "AdvisorAssignSource" NOT NULL,
    "reason" TEXT,
    "score_snapshot" JSONB,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMP(3),
    "ended_reason" TEXT,
    "replaced_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "advisor_assignments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "advisor_assignments_employee_id_status_idx" ON "advisor_assignments"("employee_id", "status");
CREATE INDEX "advisor_assignments_subject_type_subject_id_status_idx" ON "advisor_assignments"("subject_type", "subject_id", "status");
CREATE INDEX "advisor_assignments_assigned_at_idx" ON "advisor_assignments"("assigned_at");

-- 5) 同一主体只允许一条 ACTIVE 分配（Prisma schema 表达不了 WHERE，手写 partial unique）
--    并发安全：分配写入靠本索引冲突（P2002）→ 重查收敛，不用 Redis 锁
CREATE UNIQUE INDEX "advisor_assignments_active_subject_uq"
  ON "advisor_assignments" ("subject_type", "subject_id") WHERE status = 'ACTIVE';

-- 6) 外键
ALTER TABLE "advisor_assignments" ADD CONSTRAINT "advisor_assignments_employee_id_fkey"
  FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
