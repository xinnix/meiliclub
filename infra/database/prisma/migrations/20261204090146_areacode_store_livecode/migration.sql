-- CreateEnum
CREATE TYPE "AreaCodeStatus" AS ENUM ('ACTIVE', 'DISABLED');

-- AlterTable
ALTER TABLE "stores" ADD COLUMN     "live_code_id" TEXT;

-- CreateTable
CREATE TABLE "area_codes" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "status" "AreaCodeStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "area_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "area_code_scans" (
    "id" TEXT NOT NULL,
    "area_code_id" TEXT NOT NULL,
    "matched_store_id" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "distance_km" DOUBLE PRECISION,
    "source" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "area_code_scans_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "area_codes_code_key" ON "area_codes"("code");

-- CreateIndex
CREATE INDEX "area_code_scans_area_code_id_created_at_idx" ON "area_code_scans"("area_code_id", "created_at");

-- AddForeignKey
ALTER TABLE "stores" ADD CONSTRAINT "stores_live_code_id_fkey" FOREIGN KEY ("live_code_id") REFERENCES "live_codes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "area_codes" ADD CONSTRAINT "area_codes_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "area_codes" ADD CONSTRAINT "area_codes_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "area_code_scans" ADD CONSTRAINT "area_code_scans_area_code_id_fkey" FOREIGN KEY ("area_code_id") REFERENCES "area_codes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
