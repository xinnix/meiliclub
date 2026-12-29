-- 商品分享归属继承（ChannelBindingSource.REFERRAL_SHARE）与美容师企微好友确认时刻解耦（staff_wecom_added_at）
-- 完全幂等、兼容 PostgreSQL 单事务执行：新枚举值用 ::text 比较避免 unsafe use of new value 错误

ALTER TYPE "ChannelBindingSource" ADD VALUE IF NOT EXISTS 'REFERRAL_SHARE';

ALTER TABLE "channel_bindings"
  ADD COLUMN IF NOT EXISTS "staff_wecom_added_at" TIMESTAMP(3);

-- 存量有美容师的绑定均来自企微加好友线，回填 staff_wecom_added_at = updated_at
UPDATE "channel_bindings"
SET "staff_wecom_added_at" = "updated_at"
WHERE "store_staff_id" IS NOT NULL
  AND "staff_wecom_added_at" IS NULL
  AND "source"::text <> 'REFERRAL_SHARE';
