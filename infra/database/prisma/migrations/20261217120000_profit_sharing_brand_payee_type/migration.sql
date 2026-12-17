-- 第 4 步批 4B：三方分账规则扩 BRAND + 收款方语义（全部幂等；存量 ledger 视为 BRAND）
-- 与 schema.prisma 的 ProfitSharingBeneficiary.BRAND / ProfitSharingPayeeType /
-- ProfitSharingLedger.payeeType / ProfitSharingOrder.payeeSubMchid 对齐。

-- 枚举加值（Postgres 12+ 支持事务内 ADD VALUE；本迁移不引用新值做业务写入）
ALTER TYPE "ProfitSharingBeneficiary" ADD VALUE IF NOT EXISTS 'BRAND';

-- CreateEnum（幂等：DO 块吞 duplicate_object）
DO $$ BEGIN CREATE TYPE "ProfitSharingPayeeType" AS ENUM ('BRAND', 'STORE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 记账流水收款方语义：存量行默认 BRAND
ALTER TABLE "profit_sharing_ledgers"
  ADD COLUMN IF NOT EXISTS "payee_type" "ProfitSharingPayeeType" NOT NULL DEFAULT 'BRAND';

-- 执行记录收款方特约商户号：新列允许空再回填 brand_mchid（保持 nullable，旧工厂/4C 前代码可编译）
ALTER TABLE "profit_sharing_orders"
  ADD COLUMN IF NOT EXISTS "payee_sub_mchid" TEXT;

UPDATE "profit_sharing_orders"
  SET "payee_sub_mchid" = "brand_mchid"
  WHERE "payee_sub_mchid" IS NULL;
