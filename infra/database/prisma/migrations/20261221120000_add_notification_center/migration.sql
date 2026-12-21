-- 2026-12-21：通知中心 P0（员工企微应用消息推送）+ StaffAccount.wecomUserid
--
-- 幂等迁移（可重复执行）：
--   1) Notification 表 + NotificationStatus 枚举 + 索引（dedupe_key 唯一 = 事件重放幂等）
--   2) staff_accounts 增 wecom_userid 列与索引（员工企微身份直连；不设唯一，允许多 brand 重复）
--   3) permissions 增 notify:read / notify:update（管理端「通知推送记录」页与重试/测试发送）
--
-- ⚠️ 上线待办（owner 手工执行）：对目标库执行 prisma migrate deploy 或本 SQL，
--    否则通知记录写入会因缺表/缺列失败（业务侧已兜底不抛，但通知不生效）。

-- CreateEnum（幂等）
DO $$ BEGIN
  CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENT', 'SKIPPED', 'FAILED', 'READ');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "notifications" (
    "id" TEXT NOT NULL,
    "biz_type" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "recipient_type" TEXT NOT NULL,
    "recipient_id" TEXT NOT NULL,
    "wecom_userid" TEXT,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link_appid" TEXT,
    "link_page" TEXT,
    "payload" JSONB,
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "dedupe_key" TEXT NOT NULL,
    "error" TEXT,
    "sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "notifications_dedupe_key_key" ON "notifications"("dedupe_key");
CREATE INDEX IF NOT EXISTS "notifications_recipient_type_recipient_id_created_at_idx"
  ON "notifications"("recipient_type", "recipient_id", "created_at");
CREATE INDEX IF NOT EXISTS "notifications_status_created_at_idx"
  ON "notifications"("status", "created_at");

-- AlterTable: staff_accounts 企微身份直连
ALTER TABLE "staff_accounts" ADD COLUMN IF NOT EXISTS "wecom_userid" TEXT;
CREATE INDEX IF NOT EXISTS "staff_accounts_wecom_userid_idx" ON "staff_accounts"("wecom_userid");

-- Permissions: 管理端通知推送记录页（notify:read）+ 重试/测试发送（notify:update）
INSERT INTO "permissions" ("id", "resource", "action", "description")
SELECT 'p_notify_read', 'notify', 'read', '查看通知推送记录'
WHERE NOT EXISTS (
  SELECT 1 FROM "permissions" WHERE "resource" = 'notify' AND "action" = 'read'
);

INSERT INTO "permissions" ("id", "resource", "action", "description")
SELECT 'p_notify_update', 'notify', 'update', '重试通知推送 / 发送测试通知'
WHERE NOT EXISTS (
  SELECT 1 FROM "permissions" WHERE "resource" = 'notify' AND "action" = 'update'
);

UPDATE "permissions"
SET "deletedAt" = NULL
WHERE "resource" = 'notify'
  AND "action" IN ('read', 'update')
  AND "deletedAt" IS NOT NULL;
