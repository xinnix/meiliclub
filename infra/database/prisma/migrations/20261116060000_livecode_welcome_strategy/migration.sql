-- 活码欢迎福利改绑营销策略（列重命名保数据；非交互环境 migrate dev 无法确认 rename，
-- 按 Prisma 官方 rename 实践手写，效果与 migrate dev 生成等价）
-- AlterTable
-- 旧值是 coupon_templates id，在新 FK（marketing_strategies）下无对应：置空由 seed 重新绑定
UPDATE "live_codes" SET "welcome_coupon_template_id" = NULL WHERE "welcome_coupon_template_id" IS NOT NULL;
ALTER TABLE "live_codes" RENAME COLUMN "welcome_coupon_template_id" TO "welcome_strategy_id";

-- 换 FK 指向：coupon_templates → marketing_strategies
ALTER TABLE "live_codes" DROP CONSTRAINT "live_codes_welcome_coupon_template_id_fkey";
ALTER TABLE "live_codes" ADD CONSTRAINT "live_codes_welcome_strategy_id_fkey" FOREIGN KEY ("welcome_strategy_id") REFERENCES "marketing_strategies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "live_codes_welcome_coupon_template_id_idx" RENAME TO "live_codes_welcome_strategy_id_idx";
