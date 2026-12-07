-- CreateEnum
CREATE TYPE "ChannelBindingSource" AS ENUM ('STORE_CLAIM', 'WECOM_ADD', 'MIGRATION', 'ADMIN');

-- CreateEnum
CREATE TYPE "ChannelBindingStatus" AS ENUM ('ACTIVE', 'REPLACED', 'ENDED');

-- AlterTable
ALTER TABLE "channel_store_staff" ADD COLUMN     "employee_id" TEXT;

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "phone" TEXT;

-- CreateTable
CREATE TABLE "channel_bindings" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "store_id" TEXT,
    "store_staff_id" TEXT,
    "dealer_external_id" INTEGER,
    "source" "ChannelBindingSource" NOT NULL,
    "status" "ChannelBindingStatus" NOT NULL DEFAULT 'ACTIVE',
    "replaced_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "channel_bindings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "channel_bindings_user_id_status_idx" ON "channel_bindings"("user_id", "status");

-- CreateIndex
CREATE INDEX "channel_bindings_user_id_created_at_idx" ON "channel_bindings"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "channel_bindings_store_id_idx" ON "channel_bindings"("store_id");

-- CreateIndex
CREATE INDEX "channel_bindings_store_staff_id_idx" ON "channel_bindings"("store_staff_id");

-- CreateIndex
CREATE INDEX "channel_store_staff_employee_id_idx" ON "channel_store_staff"("employee_id");

-- CreateIndex
CREATE INDEX "employees_phone_idx" ON "employees"("phone");

-- 同一顾客同时只允许一条 ACTIVE 绑定：Prisma schema 表达不了 WHERE，手写 partial unique
-- （先例 advisor_assignments_active_subject_uq；并发写入靠本索引冲突 P2002 → 重查收敛）
CREATE UNIQUE INDEX "channel_bindings_active_user_uq"
  ON "channel_bindings" ("user_id") WHERE status = 'ACTIVE';

-- AddForeignKey
ALTER TABLE "channel_store_staff" ADD CONSTRAINT "channel_store_staff_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_bindings" ADD CONSTRAINT "channel_bindings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_bindings" ADD CONSTRAINT "channel_bindings_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_bindings" ADD CONSTRAINT "channel_bindings_store_staff_id_fkey" FOREIGN KEY ("store_staff_id") REFERENCES "channel_store_staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;
