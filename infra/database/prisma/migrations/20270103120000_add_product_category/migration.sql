-- 2026-12-25 商城商品分类管理（方案 B，单级分类）+ 分账类目规则改绑 category_id
-- 与 schema.prisma 的 ProductCategory / Product.categoryId / ProfitSharingRule.categoryId 对齐。
-- 全部幂等，可重复执行；旧 Product.category / ProfitSharingRule.category 文本列保留作为展示冗余与历史兜底。
--
-- 存量数据口径：
--   1) products.category 去重（trim、忽略空串）建 product_categories，回填 products.category_id；
--   2) profit_sharing_rules(scope='CATEGORY').category 文本匹配分类（不存在则新建），回填 category_id；
--   3) 新权限 productCategory:read/create/update/delete 插入，并按同 action 从 product:* 派生授权给存量角色。

-- 1) 分类表
CREATE TABLE IF NOT EXISTS "product_categories" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "sort" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "deleted_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "product_categories_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "product_categories_name_idx" ON "product_categories"("name");
CREATE INDEX IF NOT EXISTS "product_categories_status_idx" ON "product_categories"("status");
CREATE INDEX IF NOT EXISTS "product_categories_deleted_at_idx" ON "product_categories"("deleted_at");
-- 未软删分类内名称唯一（partial unique index，Prisma schema 无法表达 WHERE，故在迁移手写；服务层同样校验）
CREATE UNIQUE INDEX IF NOT EXISTS "product_categories_name_active_uq"
  ON "product_categories"("name") WHERE "deleted_at" IS NULL;

-- 2) 外键列 + 关系
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "category_id" TEXT;
ALTER TABLE "profit_sharing_rules" ADD COLUMN IF NOT EXISTS "category_id" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'products_category_id_fkey'
  ) THEN
    ALTER TABLE "products"
      ADD CONSTRAINT "products_category_id_fkey"
      FOREIGN KEY ("category_id") REFERENCES "product_categories"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profit_sharing_rules_category_id_fkey'
  ) THEN
    ALTER TABLE "profit_sharing_rules"
      ADD CONSTRAINT "profit_sharing_rules_category_id_fkey"
      FOREIGN KEY ("category_id") REFERENCES "product_categories"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "products_category_id_idx" ON "products"("category_id");
CREATE INDEX IF NOT EXISTS "profit_sharing_rules_category_id_idx"
  ON "profit_sharing_rules"("category_id");
-- 分账规则 CATEGORY 维度改按 category_id 唯一；旧 category 文本唯一索引退役（否则软删同名重建分类后新建规则会误冲突）
DROP INDEX IF EXISTS "profit_sharing_rules_category_uq";
CREATE UNIQUE INDEX IF NOT EXISTS "profit_sharing_rules_category_id_uq"
  ON "profit_sharing_rules"("category_id") WHERE "scope" = 'CATEGORY';

-- 3) 回填：从 Product.category 去重建分类
WITH names AS (
  SELECT DISTINCT btrim("category") AS name
  FROM "products"
  WHERE "category" IS NOT NULL AND btrim("category") <> ''
),
numbered AS (
  SELECT name, (row_number() OVER (ORDER BY name) - 1) * 10 AS sort
  FROM names
)
INSERT INTO "product_categories" ("id", "name", "sort", "status", "created_at", "updated_at")
SELECT
  'pc_' || substr(md5(n.name), 1, 24),
  n.name,
  n.sort,
  'ACTIVE',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM numbered n
WHERE NOT EXISTS (
  SELECT 1 FROM "product_categories" pc WHERE pc."name" = n.name
)
ON CONFLICT ("id") DO NOTHING;

-- 回填：分账规则里出现但商品侧没有的 CATEGORY 类目也建分类
WITH names AS (
  SELECT DISTINCT btrim("category") AS name
  FROM "profit_sharing_rules"
  WHERE "scope" = 'CATEGORY' AND "category" IS NOT NULL AND btrim("category") <> ''
),
numbered AS (
  SELECT
    name,
    (SELECT COALESCE(MAX("sort"), 0) FROM "product_categories")
      + row_number() OVER (ORDER BY name) * 10 AS sort
  FROM names
)
INSERT INTO "product_categories" ("id", "name", "sort", "status", "created_at", "updated_at")
SELECT
  'pc_' || substr(md5(n.name), 1, 24),
  n.name,
  n.sort,
  'ACTIVE',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM numbered n
WHERE NOT EXISTS (
  SELECT 1 FROM "product_categories" pc WHERE pc."name" = n.name
)
ON CONFLICT ("id") DO NOTHING;

-- 回填 Product.category_id
UPDATE "products" p
SET "category_id" = pc."id"
FROM "product_categories" pc
WHERE p."category_id" IS NULL
  AND p."category" IS NOT NULL
  AND btrim(p."category") = pc."name"
  AND pc."deleted_at" IS NULL;

-- 回填 ProfitSharingRule.category_id（CATEGORY 作用域）
UPDATE "profit_sharing_rules" r
SET "category_id" = pc."id", "category" = pc."name"
FROM "product_categories" pc
WHERE r."scope" = 'CATEGORY'
  AND r."category_id" IS NULL
  AND r."category" IS NOT NULL
  AND btrim(r."category") = pc."name"
  AND pc."deleted_at" IS NULL;

-- 4) 新权限 productCategory:*（幂等：不存在才插，软删恢复；并按同 action 从 product:* 派生授权给存量角色）
INSERT INTO "permissions" ("id", "resource", "action", "description")
SELECT 'p_product_category_read', 'productCategory', 'read', '查看商城商品分类'
WHERE NOT EXISTS (
  SELECT 1 FROM "permissions" WHERE "resource" = 'productCategory' AND "action" = 'read'
);
INSERT INTO "permissions" ("id", "resource", "action", "description")
SELECT 'p_product_category_create', 'productCategory', 'create', '新建商城商品分类'
WHERE NOT EXISTS (
  SELECT 1 FROM "permissions" WHERE "resource" = 'productCategory' AND "action" = 'create'
);
INSERT INTO "permissions" ("id", "resource", "action", "description")
SELECT 'p_product_category_update', 'productCategory', 'update', '编辑/启停商城商品分类'
WHERE NOT EXISTS (
  SELECT 1 FROM "permissions" WHERE "resource" = 'productCategory' AND "action" = 'update'
);
INSERT INTO "permissions" ("id", "resource", "action", "description")
SELECT 'p_product_category_delete', 'productCategory', 'delete', '删除商城商品分类'
WHERE NOT EXISTS (
  SELECT 1 FROM "permissions" WHERE "resource" = 'productCategory' AND "action" = 'delete'
);

UPDATE "permissions"
SET "deletedAt" = NULL
WHERE "resource" = 'productCategory'
  AND "action" IN ('read', 'create', 'update', 'delete')
  AND "deletedAt" IS NOT NULL;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId", "createdAt")
SELECT
  'rp_prodcat_' || rp."roleId" || '_' || np."id",
  rp."roleId",
  np."id",
  CURRENT_TIMESTAMP
FROM "role_permissions" rp
JOIN "permissions" cp
  ON cp."id" = rp."permissionId"
 AND cp."resource" = 'product'
 AND cp."action" IN ('read', 'create', 'update', 'delete')
 AND cp."deletedAt" IS NULL
JOIN "permissions" np
  ON np."resource" = 'productCategory'
 AND np."action" = cp."action"
 AND np."deletedAt" IS NULL
JOIN "roles" r
  ON r."id" = rp."roleId"
 AND r."deletedAt" IS NULL
WHERE NOT EXISTS (
  SELECT 1 FROM "role_permissions" x
  WHERE x."roleId" = rp."roleId" AND x."permissionId" = np."id"
)
ON CONFLICT DO NOTHING;
