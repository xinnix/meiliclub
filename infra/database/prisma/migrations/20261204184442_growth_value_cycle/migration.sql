-- 会员等级体系：消费门槛 → 个人周期成长值（注册日起 12 个月）
-- 折算与回填口径：上线默认 GROWTH_VALUE_PER_YUAN=1（1 元 = 1 成长值）；
-- 存量回填 = 近 12 个月净消费（支付-退款，排除兑换单，与运行时口径一致）。

-- ============================================
-- 1. 等级门槛：消费（分）→ 成长值
-- ============================================
DROP INDEX "membership_levels_min_paid_amount_fen_idx";

ALTER TABLE "membership_levels" RENAME COLUMN "min_paid_amount_fen" TO "min_growth_value";

-- 分 → 成长值（1元=1成长值：门槛 500 元 = 500 成长值）
UPDATE "membership_levels" SET "min_growth_value" = ROUND("min_growth_value" / 100.0)::int;

CREATE INDEX "membership_levels_min_growth_value_idx" ON "membership_levels"("min_growth_value");

-- ============================================
-- 2. 用户：周期锚点 + 成长值冗余字段
-- ============================================
ALTER TABLE "users" ADD COLUMN "current_cycle_end_at" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "cycle_growth_value" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN "level_id" TEXT;
ALTER TABLE "users" ADD COLUMN "lifetime_growth_value" INTEGER NOT NULL DEFAULT 0;

-- 周期锚点 = 注册日 + 12 个月（闰日由应用层 addOneYear 处理；此处简化 +1 年）
-- 注意：users 表基线列为驼峰（"createdAt"），orders/membership_levels 为 snake_case
UPDATE "users" SET "current_cycle_end_at" = "createdAt" + interval '1 year';

-- 近 12 个月净消费折算为本期成长值（拍板口径：不全历史折算，避免周年日断崖回落）
-- 口径跟随 User.totalPaidFen（含兑换单现金价款，兑换单现金是真金白银消费）
WITH recent AS (
  SELECT "user_id",
         SUM(GREATEST(0, "total_amount_fen" - COALESCE("refund_amount_fen", 0))) AS fen
  FROM "orders"
  WHERE "user_id" IS NOT NULL
    AND "status" NOT IN ('PENDING', 'CANCELLED')
    AND "created_at" >= now() - interval '12 months'
  GROUP BY "user_id"
)
UPDATE "users" u
SET "cycle_growth_value"    = ROUND(r.fen / 100.0)::int,
    "lifetime_growth_value" = ROUND(r.fen / 100.0)::int
FROM recent r
WHERE u."id" = r."user_id" AND r.fen > 0;

-- 等级快照初始匹配（门槛降序第一个达标等级）
UPDATE "users" u
SET "level_id" = (
  SELECT l."id" FROM "membership_levels" l
  WHERE l."is_active" = true AND l."min_growth_value" <= u."cycle_growth_value"
  ORDER BY l."min_growth_value" DESC
  LIMIT 1
)
WHERE u."cycle_growth_value" > 0;

ALTER TABLE "users" ALTER COLUMN "current_cycle_end_at" SET NOT NULL;

-- ============================================
-- 3. 成长值流水表
-- ============================================
CREATE TABLE "growth_value_ledgers" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    "rate" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "growth_value_ledgers_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "growth_value_ledgers_user_id_created_at_idx" ON "growth_value_ledgers"("user_id", "created_at");
CREATE UNIQUE INDEX "growth_value_ledgers_source_source_id_key" ON "growth_value_ledgers"("source", "source_id");
CREATE INDEX "users_current_cycle_end_at_idx" ON "users"("current_cycle_end_at");

ALTER TABLE "users" ADD CONSTRAINT "users_level_id_fkey" FOREIGN KEY ("level_id") REFERENCES "membership_levels"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "growth_value_ledgers" ADD CONSTRAINT "growth_value_ledgers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ============================================
-- 4. 回填 MIGRATION 流水（成长值真理源，幂等键 source+sourceId）
-- ============================================
INSERT INTO "growth_value_ledgers" ("id", "user_id", "delta", "rate", "source", "source_id", "created_at")
SELECT 'mig_' || md5(random()::text || u."id"), u."id", u."cycle_growth_value", 1, 'MIGRATION', u."id", now()
FROM "users" u
WHERE u."cycle_growth_value" > 0;
