-- CreateEnum
CREATE TYPE "ItemcodeDictType" AS ENUM ('DEALERS', 'EXPERTS', 'PRODUCTS');

-- CreateEnum
CREATE TYPE "ItemcodeSyncStatus" AS ENUM ('NEVER', 'OK', 'ERROR');

-- AlterTable
ALTER TABLE "stores" ADD COLUMN     "dealer_id" TEXT,
ADD COLUMN     "external_id" INTEGER,
ADD COLUMN     "latitude" DOUBLE PRECISION,
ADD COLUMN     "longitude" DOUBLE PRECISION,
ADD COLUMN     "source_updated_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "channel_dealers" (
    "id" TEXT NOT NULL,
    "external_id" INTEGER NOT NULL,
    "dealer_code" TEXT,
    "name" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "parent_external_id" INTEGER,
    "phone" TEXT,
    "contact" TEXT,
    "province" TEXT,
    "city" TEXT,
    "district" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "source_updated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "channel_dealers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "channel_store_staff" (
    "id" TEXT NOT NULL,
    "external_id" INTEGER NOT NULL,
    "saler_code" TEXT,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "store_id" TEXT,
    "store_external_id" INTEGER,
    "store_name" TEXT,
    "status" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "source_updated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "channel_store_staff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "itemcode_products" (
    "id" TEXT NOT NULL,
    "external_id" INTEGER NOT NULL,
    "cat_number" TEXT,
    "productno" TEXT,
    "name" TEXT NOT NULL,
    "brand_id" INTEGER,
    "brand_name" TEXT,
    "status" TEXT,
    "buy_point" INTEGER,
    "sale_point" INTEGER,
    "is_ecommerce" BOOLEAN NOT NULL DEFAULT false,
    "main_image" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "source_updated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "itemcode_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "itemcode_sync_cursor" (
    "id" TEXT NOT NULL,
    "dict_type" "ItemcodeDictType" NOT NULL,
    "cursor_update_time" TEXT,
    "cursor_id" INTEGER,
    "last_incr_sync_at" TIMESTAMP(3),
    "last_full_check_at" TIMESTAMP(3),
    "last_status" "ItemcodeSyncStatus" NOT NULL DEFAULT 'NEVER',
    "last_error" TEXT,
    "last_count" INTEGER,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "itemcode_sync_cursor_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "channel_dealers_external_id_key" ON "channel_dealers"("external_id");

-- CreateIndex
CREATE UNIQUE INDEX "channel_store_staff_external_id_key" ON "channel_store_staff"("external_id");

-- CreateIndex
CREATE INDEX "channel_store_staff_store_id_idx" ON "channel_store_staff"("store_id");

-- CreateIndex
CREATE INDEX "channel_store_staff_phone_idx" ON "channel_store_staff"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "itemcode_products_external_id_key" ON "itemcode_products"("external_id");

-- CreateIndex
CREATE INDEX "itemcode_products_cat_number_idx" ON "itemcode_products"("cat_number");

-- CreateIndex
CREATE UNIQUE INDEX "itemcode_sync_cursor_dict_type_key" ON "itemcode_sync_cursor"("dict_type");

-- CreateIndex
CREATE UNIQUE INDEX "stores_external_id_key" ON "stores"("external_id");

-- CreateIndex
CREATE INDEX "stores_dealer_id_idx" ON "stores"("dealer_id");

-- AddForeignKey
ALTER TABLE "stores" ADD CONSTRAINT "stores_dealer_id_fkey" FOREIGN KEY ("dealer_id") REFERENCES "channel_dealers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_store_staff" ADD CONSTRAINT "channel_store_staff_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

