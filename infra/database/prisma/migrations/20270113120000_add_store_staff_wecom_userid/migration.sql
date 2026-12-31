-- 2027-01-13 组织人员主数据收口 P0：channel_store_staff 追加企微成员 userid（身份属性）
-- 幂等、可重复执行；只增可空列与普通索引，不改旧字段/旧主键。
ALTER TABLE "channel_store_staff" ADD COLUMN IF NOT EXISTS "wecom_userid" TEXT;
CREATE INDEX IF NOT EXISTS "channel_store_staff_wecom_userid_idx" ON "channel_store_staff"("wecom_userid");
