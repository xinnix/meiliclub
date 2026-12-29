-- 2027-01-09 新人礼独立单元 + 商城抵扣券（MALL_DISCOUNT）+ 到店券先入包后选店支持 + 新人礼管理权限
-- 严格幂等（可重复执行不报错）

-- 1. CouponKind 枚举新增 MALL_DISCOUNT
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON e.enumtypid = t.oid
    WHERE t.typname = 'CouponKind' AND e.enumlabel = 'MALL_DISCOUNT'
  ) THEN
    ALTER TYPE "CouponKind" ADD VALUE 'MALL_DISCOUNT';
  END IF;
END $$;

-- 2. 新增枚举（幂等）
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CouponApplyScopeType') THEN
    CREATE TYPE "CouponApplyScopeType" AS ENUM ('ALL', 'CATEGORY', 'PRODUCT');
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CouponValidityType') THEN
    CREATE TYPE "CouponValidityType" AS ENUM ('RELATIVE_DAYS', 'FIXED_RANGE');
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'WelcomeGiftPackStatus') THEN
    CREATE TYPE "WelcomeGiftPackStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'WelcomeGiftEligibilityMode') THEN
    CREATE TYPE "WelcomeGiftEligibilityMode" AS ENUM ('ONCE_EVER', 'NO_PAID_ORDER', 'REGISTERED_WITHIN_DAYS');
  END IF;
END $$;

-- 3. CouponTemplate 扩展：product_id 改可空 + 适用范围/门槛/抵扣面额/有效期模式
ALTER TABLE "coupon_templates"
  ALTER COLUMN "product_id" DROP NOT NULL;

ALTER TABLE "coupon_templates"
  ADD COLUMN IF NOT EXISTS "apply_scope_type" "CouponApplyScopeType" NOT NULL DEFAULT 'PRODUCT',
  ADD COLUMN IF NOT EXISTS "apply_scope_ids" JSONB,
  ADD COLUMN IF NOT EXISTS "min_order_fen" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "discount_fen" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "validity_type" "CouponValidityType" NOT NULL DEFAULT 'RELATIVE_DAYS',
  ADD COLUMN IF NOT EXISTS "valid_start_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "valid_end_at" TIMESTAMP(3);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'OrderRefundRequestStatus') THEN
    CREATE TYPE "OrderRefundRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
  END IF;
END $$;

-- 3.5 Order 表新增用户售后/退款申请字段（全部可空，幂等）
ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "refund_request_status" "OrderRefundRequestStatus",
  ADD COLUMN IF NOT EXISTS "refund_request_reason" TEXT,
  ADD COLUMN IF NOT EXISTS "refund_request_note" TEXT,
  ADD COLUMN IF NOT EXISTS "refund_requested_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "refund_reviewed_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "refund_reviewed_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "refund_reject_reason" TEXT;

CREATE INDEX IF NOT EXISTS "orders_refund_request_status_idx"
  ON "orders" ("refund_request_status");

-- 4. 新人礼活动表 welcome_gift_packs
CREATE TABLE IF NOT EXISTS "welcome_gift_packs" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "subtitle" TEXT,
  "cover_image" TEXT,
  "status" "WelcomeGiftPackStatus" NOT NULL DEFAULT 'DRAFT',
  "eligibility_mode" "WelcomeGiftEligibilityMode" NOT NULL DEFAULT 'ONCE_EVER',
  "eligibility_days" INTEGER,
  "require_phone" BOOLEAN NOT NULL DEFAULT false,
  "show_home_popup" BOOLEAN NOT NULL DEFAULT true,
  "show_home_entry" BOOLEAN NOT NULL DEFAULT true,
  "start_at" TIMESTAMP(3),
  "end_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "welcome_gift_packs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "welcome_gift_packs_status_idx"
  ON "welcome_gift_packs" ("status");

-- 5. 新人礼子券项表 welcome_gift_pack_items
CREATE TABLE IF NOT EXISTS "welcome_gift_pack_items" (
  "id" TEXT NOT NULL,
  "pack_id" TEXT NOT NULL,
  "coupon_template_id" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL DEFAULT 1,
  "sort" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "welcome_gift_pack_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "welcome_gift_pack_items_pack_id_coupon_template_id_key"
  ON "welcome_gift_pack_items" ("pack_id", "coupon_template_id");

CREATE INDEX IF NOT EXISTS "welcome_gift_pack_items_pack_id_sort_idx"
  ON "welcome_gift_pack_items" ("pack_id", "sort");

CREATE INDEX IF NOT EXISTS "welcome_gift_pack_items_coupon_template_id_idx"
  ON "welcome_gift_pack_items" ("coupon_template_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'welcome_gift_pack_items_pack_id_fkey'
  ) THEN
    ALTER TABLE "welcome_gift_pack_items"
      ADD CONSTRAINT "welcome_gift_pack_items_pack_id_fkey"
      FOREIGN KEY ("pack_id") REFERENCES "welcome_gift_packs"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'welcome_gift_pack_items_coupon_template_id_fkey'
  ) THEN
    ALTER TABLE "welcome_gift_pack_items"
      ADD CONSTRAINT "welcome_gift_pack_items_coupon_template_id_fkey"
      FOREIGN KEY ("coupon_template_id") REFERENCES "coupon_templates"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- 6. 新人礼领取记录表 welcome_gift_claims
CREATE TABLE IF NOT EXISTS "welcome_gift_claims" (
  "id" TEXT NOT NULL,
  "pack_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "phone" TEXT,
  "source" TEXT NOT NULL DEFAULT 'DIRECT',
  "coupon_ids" JSONB NOT NULL,
  "skipped_items" JSONB,
  "claimed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "welcome_gift_claims_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "welcome_gift_claims_pack_id_user_id_key"
  ON "welcome_gift_claims" ("pack_id", "user_id");

CREATE INDEX IF NOT EXISTS "welcome_gift_claims_pack_id_phone_idx"
  ON "welcome_gift_claims" ("pack_id", "phone");

CREATE INDEX IF NOT EXISTS "welcome_gift_claims_user_id_idx"
  ON "welcome_gift_claims" ("user_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'welcome_gift_claims_pack_id_fkey'
  ) THEN
    ALTER TABLE "welcome_gift_claims"
      ADD CONSTRAINT "welcome_gift_claims_pack_id_fkey"
      FOREIGN KEY ("pack_id") REFERENCES "welcome_gift_packs"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'welcome_gift_claims_user_id_fkey'
  ) THEN
    ALTER TABLE "welcome_gift_claims"
      ADD CONSTRAINT "welcome_gift_claims_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- 7. 管理端「新人礼」权限点 welcomeGift:read/create/update/delete（幂等写入并授予 super_admin）
INSERT INTO "permissions" ("id", "resource", "action", "description")
SELECT v."id", v."resource", v."action", v."description"
FROM (
  VALUES
    ('p_welcome_gift_read',   'welcomeGift', 'read',   '新人礼 · 查看'),
    ('p_welcome_gift_create', 'welcomeGift', 'create', '新人礼 · 新建'),
    ('p_welcome_gift_update', 'welcomeGift', 'update', '新人礼 · 编辑'),
    ('p_welcome_gift_delete', 'welcomeGift', 'delete', '新人礼 · 删除')
) AS v("id", "resource", "action", "description")
WHERE NOT EXISTS (
  SELECT 1 FROM "permissions" p
  WHERE p."resource" = v."resource" AND p."action" = v."action"
);

UPDATE "permissions"
SET "deletedAt" = NULL
WHERE "resource" = 'welcomeGift'
  AND "action" IN ('read', 'create', 'update', 'delete')
  AND "deletedAt" IS NOT NULL;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId", "createdAt")
SELECT
  'rp_welcome_gift_' || r."id" || '_' || p."id",
  r."id",
  p."id",
  CURRENT_TIMESTAMP
FROM "roles" r
JOIN "permissions" p
  ON p."resource" = 'welcomeGift'
 AND p."action" IN ('read', 'create', 'update', 'delete')
 AND p."deletedAt" IS NULL
WHERE r."deletedAt" IS NULL
  AND r."slug" = 'super_admin'
ON CONFLICT DO NOTHING;
