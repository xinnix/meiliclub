-- 区域码层级改造（纯增量）：
-- 1) stores 增加省/市/区筛选字段（可选任意级筛选），并从上级 Dealer 回填存量同步门店
-- 2) area_code_stores 关联表：区域码(storeId 空) ↔ 所含门店码(storeId 非空)

-- AlterTable
ALTER TABLE "stores" ADD COLUMN     "city" TEXT,
ADD COLUMN     "district" TEXT,
ADD COLUMN     "province" TEXT;

-- 存量回填：同步门店上级 Dealer（level=地区）上的省市区；已有值不覆盖
UPDATE "stores" s
SET
  "province" = COALESCE(s."province", d."province"),
  "city" = COALESCE(s."city", d."city"),
  "district" = COALESCE(s."district", d."district")
FROM "channel_dealers" d
WHERE s."dealer_id" = d."id"
  AND (s."province" IS NULL OR s."city" IS NULL OR s."district" IS NULL);

-- CreateTable
CREATE TABLE "area_code_stores" (
    "id" TEXT NOT NULL,
    "area_code_id" TEXT NOT NULL,
    "store_code_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "area_code_stores_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "area_code_stores_store_code_id_idx" ON "area_code_stores"("store_code_id");

-- CreateIndex
CREATE UNIQUE INDEX "area_code_stores_area_code_id_store_code_id_key" ON "area_code_stores"("area_code_id", "store_code_id");

-- AddForeignKey
ALTER TABLE "area_code_stores" ADD CONSTRAINT "area_code_stores_area_code_id_fkey" FOREIGN KEY ("area_code_id") REFERENCES "area_codes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "area_code_stores" ADD CONSTRAINT "area_code_stores_store_code_id_fkey" FOREIGN KEY ("store_code_id") REFERENCES "area_codes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
