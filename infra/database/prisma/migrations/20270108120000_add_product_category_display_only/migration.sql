-- 2027-01-08 门店产品仅展示分类（display_only）
-- 与 schema.prisma 的 ProductCategory.displayOnly 对齐。
-- 全部幂等，可重复执行：加列 + 确保存在 ACTIVE 分类「门店产品」且 display_only=true。
-- 已存在同名未删除分类则复用并置为仅展示（保留已有 sort 不覆盖）；新建时 sort 排最后。

ALTER TABLE "product_categories"
  ADD COLUMN IF NOT EXISTS "display_only" BOOLEAN NOT NULL DEFAULT false;

-- 已存在同名未删除分类：复用并置为仅展示 + ACTIVE（不覆盖 sort）
UPDATE "product_categories"
SET "display_only" = true,
    "status" = 'ACTIVE',
    "updated_at" = CURRENT_TIMESTAMP
WHERE "name" = '门店产品'
  AND "deleted_at" IS NULL
  AND ("display_only" = false OR "status" <> 'ACTIVE');

-- 不存在同名未删除分类：新建，sort 排最后
INSERT INTO "product_categories" ("id", "name", "sort", "status", "display_only", "created_at", "updated_at")
SELECT
  'pc_store_products_display_only',
  '门店产品',
  COALESCE(
    (SELECT MAX("sort") FROM "product_categories" WHERE "deleted_at" IS NULL),
    0
  ) + 10,
  'ACTIVE',
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "product_categories"
  WHERE "name" = '门店产品' AND "deleted_at" IS NULL
)
ON CONFLICT ("id") DO NOTHING;
