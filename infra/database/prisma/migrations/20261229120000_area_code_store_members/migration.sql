-- 区域码简化：
-- 1) area_code_stores 成员从「门店码（area_codes）」改为「门店（stores）」
-- 2) 清理旧固定门店码（area_codes.store_id 非空）与 area_codes.store_id 列
-- 3) 确保存在一张系统保留的默认全局码（无门店成员 → 全国就近匹配）

-- 1) 增加 store_id 并从旧 store_code_id 指向的门店码回填
ALTER TABLE "area_code_stores" ADD COLUMN "store_id" TEXT;

UPDATE "area_code_stores" acs
SET "store_id" = ac."store_id"
FROM "area_codes" ac
WHERE acs."store_code_id" = ac."id";

-- 回填不到门店的残留成员行删除
DELETE FROM "area_code_stores" WHERE "store_id" IS NULL;

-- 2) 拆除旧关联列与约束（必须在删除旧固定门店码之前，避免级联误删已回填的成员行）
DROP INDEX "area_code_stores_store_code_id_idx";
DROP INDEX "area_code_stores_area_code_id_store_code_id_key";
ALTER TABLE "area_code_stores" DROP CONSTRAINT "area_code_stores_store_code_id_fkey";
ALTER TABLE "area_code_stores" DROP COLUMN "store_code_id";

-- 3) 删除旧固定门店码及其残留（area_code_scans 由外键级联清理）
DELETE FROM "area_codes" WHERE "store_id" IS NOT NULL;

-- 4) 删除 area_codes.store_id 列与约束
DROP INDEX "area_codes_store_id_key";
ALTER TABLE "area_codes" DROP CONSTRAINT "area_codes_store_id_fkey";
ALTER TABLE "area_codes" DROP COLUMN "store_id";

-- 5) 新成员唯一约束 / 索引 / 外键（门店删除级联清理成员关系）
CREATE UNIQUE INDEX "area_code_stores_area_code_id_store_id_key" ON "area_code_stores"("area_code_id", "store_id");

CREATE INDEX "area_code_stores_store_id_idx" ON "area_code_stores"("store_id");

ALTER TABLE "area_code_stores" ADD CONSTRAINT "area_code_stores_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 6) 确保存在一张默认全局码（无门店成员）；已有全局码则不重复插入
DO $$
DECLARE
  v_code TEXT;
  v_id TEXT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "area_codes" ac
    WHERE NOT EXISTS (
      SELECT 1 FROM "area_code_stores" acs WHERE acs."area_code_id" = ac."id"
    )
  ) THEN
    LOOP
      -- md5 hex 为 base36 子集，截 8 位
      v_code := 'ac_' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
      EXIT WHEN NOT EXISTS (SELECT 1 FROM "area_codes" WHERE "code" = v_code);
    END LOOP;
    v_id := md5(random()::text || clock_timestamp()::text);
    INSERT INTO "area_codes" ("id", "name", "code", "status", "created_at", "updated_at")
    VALUES (v_id, '默认全局码', v_code, 'ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
  END IF;
END $$;
