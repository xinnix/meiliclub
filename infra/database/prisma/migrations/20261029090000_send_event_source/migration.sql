-- CreateEnum
CREATE TYPE "SendEventSource" AS ENUM ('COPILOT', 'TASK', 'PRODUCT_CARD', 'COUPON_CARD');

-- AlterTable
ALTER TABLE "send_events" ADD COLUMN     "source" "SendEventSource";

-- Backfill（2026-10-29 侧边栏两 Tab 改版：按旧字段推断来源，保证 30 日滚动窗趋势不断档）
-- strategy 非空 = AI 话术；text 且无 strategy = 任务跟进话术；卡片按快照「兑换卡：」前缀（历史即为全角冒号）区分
UPDATE "send_events" SET "source" = 'COPILOT' WHERE "strategy" IS NOT NULL;
UPDATE "send_events" SET "source" = 'TASK' WHERE "strategy" IS NULL AND "msg_type" = 'text';
UPDATE "send_events" SET "source" = 'COUPON_CARD' WHERE "strategy" IS NULL AND "msg_type" = 'miniprogram' AND "content_snapshot" LIKE '兑换卡%';
UPDATE "send_events" SET "source" = 'PRODUCT_CARD' WHERE "strategy" IS NULL AND "msg_type" = 'miniprogram' AND "source" IS NULL;
