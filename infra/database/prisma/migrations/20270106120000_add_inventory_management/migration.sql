-- 2026-12-27 商城商品库存管理（W1 后端）
-- 与 schema.prisma 的 Product.lowStockThreshold / ProductStockLog / OrderItem.stockReserved 对齐。
-- 全部幂等，可重复执行：
--   1) products 加低库存阈值列（null = 走全局设置 INVENTORY_LOW_STOCK_THRESHOLD 默认 5）；
--   2) 新表 product_stock_logs（库存流水审计，枚举 ProductStockLogType）；
--   3) order_items 加 stock_reserved 标记（历史订单默认 false，不回补，杜绝「空→数字」幽灵回补）；
--   4) 新权限 inventory:read / inventory:adjust，按 seed 角色分配口径授予 super_admin / admin / viewer(read)。

-- 1) products 低库存阈值
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "low_stock_threshold" INTEGER;

-- 2) 库存流水表
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ProductStockLogType') THEN
    CREATE TYPE "ProductStockLogType" AS ENUM (
      'INIT',
      'RESERVE',
      'RESTORE',
      'ADJUST_SET',
      'ADJUST_DELTA'
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "product_stock_logs" (
  "id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "type" "ProductStockLogType" NOT NULL,
  "delta" INTEGER NOT NULL,
  "before_stock" INTEGER,
  "after_stock" INTEGER,
  "order_id" TEXT,
  "order_no" TEXT,
  "reason" TEXT,
  "note" TEXT,
  "operator_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_stock_logs_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'product_stock_logs_product_id_fkey'
  ) THEN
    ALTER TABLE "product_stock_logs"
      ADD CONSTRAINT "product_stock_logs_product_id_fkey"
      FOREIGN KEY ("product_id") REFERENCES "products"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'product_stock_logs_operator_id_fkey'
  ) THEN
    ALTER TABLE "product_stock_logs"
      ADD CONSTRAINT "product_stock_logs_operator_id_fkey"
      FOREIGN KEY ("operator_id") REFERENCES "admins"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "product_stock_logs_product_id_created_at_idx"
  ON "product_stock_logs"("product_id", "created_at");
CREATE INDEX IF NOT EXISTS "product_stock_logs_created_at_idx"
  ON "product_stock_logs"("created_at");
CREATE INDEX IF NOT EXISTS "product_stock_logs_order_id_idx"
  ON "product_stock_logs"("order_id");

-- 3) order_items 预占标记（历史订单一律 false）
ALTER TABLE "order_items"
  ADD COLUMN IF NOT EXISTS "stock_reserved" BOOLEAN NOT NULL DEFAULT false;

-- 4) 新权限 inventory:read / inventory:adjust
INSERT INTO "permissions" ("id", "resource", "action", "description")
SELECT 'p_inventory_read', 'inventory', 'read', '库存管理 · 查看库存与流水'
WHERE NOT EXISTS (
  SELECT 1 FROM "permissions" WHERE "resource" = 'inventory' AND "action" = 'read'
);
INSERT INTO "permissions" ("id", "resource", "action", "description")
SELECT 'p_inventory_adjust', 'inventory', 'adjust', '库存管理 · 调整库存'
WHERE NOT EXISTS (
  SELECT 1 FROM "permissions" WHERE "resource" = 'inventory' AND "action" = 'adjust'
);

UPDATE "permissions"
SET "deletedAt" = NULL
WHERE "resource" = 'inventory'
  AND "action" IN ('read', 'adjust')
  AND "deletedAt" IS NOT NULL;

-- 角色授权（与 seed 一致：super_admin 全量；admin 全量非 delete；viewer 仅 read）
INSERT INTO "role_permissions" ("id", "roleId", "permissionId", "createdAt")
SELECT
  'rp_inventory_' || r."id" || '_' || p."id",
  r."id",
  p."id",
  CURRENT_TIMESTAMP
FROM "roles" r
JOIN "permissions" p
  ON p."resource" = 'inventory'
 AND p."deletedAt" IS NULL
WHERE r."deletedAt" IS NULL
  AND (
    r."slug" IN ('super_admin', 'admin')
    OR (r."slug" = 'viewer' AND p."action" = 'read')
  )
ON CONFLICT DO NOTHING;
