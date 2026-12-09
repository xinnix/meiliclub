-- M2: 区域码固定门店（area_codes.store_id，一店最多一张固定码）
-- 生成方式：共享库并发下 migrate diff(from-migrations → to-schema) + migrate deploy（同 M1）

-- AlterTable
ALTER TABLE "area_codes" ADD COLUMN     "store_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "area_codes_store_id_key" ON "area_codes"("store_id");

-- AddForeignKey
ALTER TABLE "area_codes" ADD CONSTRAINT "area_codes_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

