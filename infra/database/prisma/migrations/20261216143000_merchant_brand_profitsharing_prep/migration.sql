-- 商户台账扩展：商户全称、连锁品牌工具箱入品牌标记、品牌直营店标记、绑定来源（存量零迁移）

-- AlterTable
ALTER TABLE "merchants"
  ADD COLUMN IF NOT EXISTS "merchant_full_name" TEXT,
  ADD COLUMN IF NOT EXISTS "brand_store_joined" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "is_direct_operated" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "bind_source" TEXT NOT NULL DEFAULT 'APPLY4SUB';
