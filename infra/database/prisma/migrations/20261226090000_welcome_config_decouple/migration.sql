-- 加好友欢迎语配置单一入口（方案 B：脱离营销策略）
-- 顺序：1/2 回填 welcomeCard / WELCOME_DEFAULT_CARD → 3 停用原欢迎用策略 → 4 删列。

-- 1. 活码回填：绑定了策略且该策略有券模板的活码，把券模板 id 收进 welcomeCard.couponTemplateId
--    （welcome_card 为 NULL / JSON null → 写 COUPON 卡；已是 COUPON 且缺 couponTemplateId → 合并补上；
--     其余显式卡型 NONE/PRODUCT/SKIN 不动）
UPDATE "live_codes" lc
SET "welcome_card" = CASE
  WHEN lc."welcome_card" IS NULL OR lc."welcome_card" = 'null'::jsonb
    THEN jsonb_build_object('kind', 'COUPON', 'couponTemplateId', ms."coupon_template_id")
  ELSE lc."welcome_card" || jsonb_build_object('couponTemplateId', ms."coupon_template_id")
END
FROM "marketing_strategies" ms
WHERE lc."welcome_strategy_id" = ms."id"
  AND ms."coupon_template_id" IS NOT NULL
  AND (
    lc."welcome_card" IS NULL
    OR lc."welcome_card" = 'null'::jsonb
    OR (
      lc."welcome_card"->>'kind' = 'COUPON'
      AND NULLIF(lc."welcome_card"->>'couponTemplateId', '') IS NULL
    )
  );

-- 2. 全局默认回填：把 is_welcome_default=true 策略的券模板写入 SystemSetting WELCOME_DEFAULT_CARD
-- 2a. key 不存在 → 插入（id 手工给唯一值；表列 camelCase：isSecret/createdAt/updatedAt）
INSERT INTO "system_settings" ("id", "key", "value", "group", "isSecret", "updatedAt", "createdAt")
SELECT
  'cmig_welcome_default_card',
  'WELCOME_DEFAULT_CARD',
  jsonb_build_object('kind', 'COUPON', 'couponTemplateId', ms."coupon_template_id")::text,
  'channel',
  false,
  now(),
  now()
FROM "marketing_strategies" ms
WHERE ms."is_welcome_default" = true
  AND ms."coupon_template_id" IS NOT NULL
ORDER BY ms."created_at" ASC
LIMIT 1
ON CONFLICT ("key") DO NOTHING;

-- 2b. key 存在：仅当 kind=COUPON 缺 couponTemplateId（或空值可当未配置）时合并补上；已带或显式 NONE/PRODUCT/SKIN 不动
UPDATE "system_settings" ss
SET "value" = CASE
      WHEN ss."value" IS NULL OR btrim(ss."value") = ''
        THEN jsonb_build_object('kind', 'COUPON', 'couponTemplateId', tpl.id)::text
      ELSE (ss."value"::jsonb || jsonb_build_object('couponTemplateId', tpl.id))::text
    END,
    "updatedAt" = now()
FROM (
  SELECT "coupon_template_id" AS id
  FROM "marketing_strategies"
  WHERE "is_welcome_default" = true
    AND "coupon_template_id" IS NOT NULL
  ORDER BY "created_at" ASC
  LIMIT 1
) tpl
WHERE ss."key" = 'WELCOME_DEFAULT_CARD'
  AND (
    ss."value" IS NULL
    OR btrim(ss."value") = ''
    OR (
      ss."value"::jsonb->>'kind' = 'COUPON'
      AND NULLIF(ss."value"::jsonb->>'couponTemplateId', '') IS NULL
    )
  );

-- 3. 停用原欢迎用策略（全局默认策略 + 被活码绑定的策略；不删历史 run）
UPDATE "marketing_strategies"
SET "status" = 'DISABLED',
    "updated_at" = now()
WHERE "is_welcome_default" = true
   OR "id" IN (
     SELECT DISTINCT "welcome_strategy_id"
     FROM "live_codes"
     WHERE "welcome_strategy_id" IS NOT NULL
   );

-- 4. 删除废弃列（PG 自动带走依赖的 FK / 索引）
ALTER TABLE "live_codes" DROP COLUMN "welcome_strategy_id";
ALTER TABLE "marketing_strategies" DROP COLUMN "is_welcome_default";
