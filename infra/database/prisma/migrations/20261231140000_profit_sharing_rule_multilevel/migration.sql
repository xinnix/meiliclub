-- 2026-12-24 分账规则改为「一条规则覆盖各级比例」并新增美容师分账（全部幂等，可重复执行）
-- 与 schema.prisma 的 ProfitSharingRule（四列比例、去 beneficiary）/ ProfitSharingLedger
-- （beauticianRateBps / beauticianAmountFen / beauticianExternalId）/
-- ProfitSharingBeneficiary.BEAUTICIAN 对齐，排序在 20261231130000_add_service_catalog_and_store_links 之后。
--
-- 存量数据折算口径（仅当旧 beneficiary 列仍存在时执行一次）：
--   按 (scope, category, product_id) 分组，组内按受益方聚合为一行多级比例：
--   - dealer_rate_bps / store_rate_bps / brand_rate_bps：取组内 beneficiary 对应「启用行」的 rate_bps，
--     disabled 或缺失填 0；beautician_rate_bps 存量为 0（美容师此前不分账）。
--   - enabled：组内任一行启用即启用（BOOL_OR）。
--   - effective_from / effective_to：仅取组内启用行，最早开始 / 最晚结束（无则 NULL）。
--   - 保留的 keeper 行：组内 enabled 优先、再按 created_at / id 取第一条，沿用其 id 与审计字段。
--   - 旧 partial unique index 按受益方分行，同维度最多 3 行（DEALER/STORE/BRAND），折算后收敛为 1 行。
--
-- 回滚说明（不可完全可逆，按需人工处理）：
--   折算把同一维度多受益方行合并为一行，旧行 id 与非 keeper 行的审计字段已丢失，无法自动还原。
--   如需回滚到按受益方分行：先 ALTER TABLE profit_sharing_rules ADD COLUMN beneficiary ...（按维度唯一性
--   拆分回最多 3 行，rate 从对应列取值、其余列置 0）再删除四列与新索引、重建旧唯一索引；
--   ledger 的 beautician_* 三列可直接 DROP COLUMN（旧代码忽略未知列，保留亦不影响读取）。
--   ProfitSharingBeneficiary 枚举值 BEAUTICIAN 无法删除（Postgres 不支持 DROP VALUE），保留无害。

-- 枚举加值（Postgres 12+ 支持；本迁移不写入 BEAUTICIAN 枚举值）
ALTER TYPE "ProfitSharingBeneficiary" ADD VALUE IF NOT EXISTS 'BEAUTICIAN';

-- 规则表：四列比例（默认 0 = 该级不分）
ALTER TABLE "profit_sharing_rules"
  ADD COLUMN IF NOT EXISTS "dealer_rate_bps" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "store_rate_bps" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "beautician_rate_bps" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "brand_rate_bps" INTEGER NOT NULL DEFAULT 0;

-- 存量数据折算（幂等门禁：beneficiary 列存在才执行；重复执行直接跳过）
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'profit_sharing_rules'
      AND column_name = 'beneficiary'
  ) THEN
    UPDATE "profit_sharing_rules" AS r
    SET
      "dealer_rate_bps" = agg."dealer_rate_bps",
      "store_rate_bps" = agg."store_rate_bps",
      "beautician_rate_bps" = 0,
      "brand_rate_bps" = agg."brand_rate_bps",
      "enabled" = agg."enabled",
      "effective_from" = agg."effective_from",
      "effective_to" = agg."effective_to"
    FROM (
      SELECT
        "scope",
        "category",
        "product_id",
        COALESCE(MAX("rate_bps") FILTER (WHERE "beneficiary" = 'DEALER' AND "enabled"), 0) AS "dealer_rate_bps",
        COALESCE(MAX("rate_bps") FILTER (WHERE "beneficiary" = 'STORE' AND "enabled"), 0) AS "store_rate_bps",
        COALESCE(MAX("rate_bps") FILTER (WHERE "beneficiary" = 'BRAND' AND "enabled"), 0) AS "brand_rate_bps",
        BOOL_OR("enabled") AS "enabled",
        MIN("effective_from") FILTER (WHERE "enabled") AS "effective_from",
        MAX("effective_to") FILTER (WHERE "enabled") AS "effective_to"
      FROM "profit_sharing_rules"
      GROUP BY "scope", "category", "product_id"
    ) AS agg
    WHERE r."scope" = agg."scope"
      AND r."category" IS NOT DISTINCT FROM agg."category"
      AND r."product_id" IS NOT DISTINCT FROM agg."product_id"
      AND r."id" IN (
        SELECT DISTINCT ON ("scope", "category", "product_id") "id"
        FROM "profit_sharing_rules"
        ORDER BY "scope", "category", "product_id", "enabled" DESC, "created_at", "id"
      );

    -- 删除同维度非 keeper 行（同维度只剩聚合后的一行）
    DELETE FROM "profit_sharing_rules" AS r
    WHERE r."id" NOT IN (
      SELECT DISTINCT ON ("scope", "category", "product_id") "id"
      FROM "profit_sharing_rules"
      ORDER BY "scope", "category", "product_id", "enabled" DESC, "created_at", "id"
    );
  END IF;
END $$;

-- 旧的按受益方维度索引 / 唯一索引
DROP INDEX IF EXISTS "profit_sharing_rules_beneficiary_scope_idx";
DROP INDEX IF EXISTS "profit_sharing_rules_default_uq";
DROP INDEX IF EXISTS "profit_sharing_rules_category_uq";
DROP INDEX IF EXISTS "profit_sharing_rules_product_uq";

ALTER TABLE "profit_sharing_rules" DROP COLUMN IF EXISTS "beneficiary";

-- 新的按维度唯一性（DEFAULT 全表 1 条；CATEGORY 按 category 唯一；PRODUCT 按 product_id 唯一）
CREATE INDEX IF NOT EXISTS "profit_sharing_rules_scope_idx" ON "profit_sharing_rules"("scope");
CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_rules_default_uq"
  ON "profit_sharing_rules"("scope") WHERE "scope" = 'DEFAULT';
CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_rules_category_uq"
  ON "profit_sharing_rules"("category") WHERE "scope" = 'CATEGORY';
CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_rules_product_uq"
  ON "profit_sharing_rules"("product_id") WHERE "scope" = 'PRODUCT';

-- 记账流水：美容师份额与归属（无归属 = NULL / 0）
ALTER TABLE "profit_sharing_ledgers"
  ADD COLUMN IF NOT EXISTS "beautician_rate_bps" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "beautician_amount_fen" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "beautician_external_id" INTEGER;

CREATE INDEX IF NOT EXISTS "profit_sharing_ledgers_beautician_external_id_idx"
  ON "profit_sharing_ledgers"("beautician_external_id");
