-- 2026-12-25 分账规则新增「资金进入主体（收款主体）」payee_type（幂等，可重复执行）
-- 与 schema.prisma 的 ProfitSharingRule.payeeType 对齐（枚举复用 20261217120000 已建的 ProfitSharingPayeeType）。
--
-- 存量数据口径：
--   - 只加列、默认 BRAND，不改写任何存量比例；存量规则自动视为「品牌收款，品牌得余款」。
--   - 收款方列（BRAND → brand_rate_bps；STORE → store_rate_bps）不参与校验与计算，
--     规则保存/启用时由应用层归一化归零；因此存量非 0 的收款方列不阻塞编辑，算账仍按忽略该列口径。
ALTER TABLE "profit_sharing_rules"
  ADD COLUMN IF NOT EXISTS "payee_type" "ProfitSharingPayeeType" NOT NULL DEFAULT 'BRAND';
