-- 绑门店补全 W2（item 52）：扫码绑店来源枚举 + 领取流水门店审计列
-- 条件守卫可重复执行（共享库多 worktree 并行批次防撞车）

-- AlterEnum
ALTER TYPE "ChannelBindingSource" ADD VALUE IF NOT EXISTS 'ITEMCODE_SCAN';

-- AlterTable（扫码绑店审计，随核销回填；无外键，纯审计列）
ALTER TABLE "itemcode_claim_ledger" ADD COLUMN IF NOT EXISTS "store_external_id" INTEGER;
ALTER TABLE "itemcode_claim_ledger" ADD COLUMN IF NOT EXISTS "store_id" TEXT;
