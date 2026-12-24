-- AlterTable
ALTER TABLE "skin_service_items" ADD COLUMN     "category_id" TEXT,
ADD COLUMN     "images" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "original_price_fen" INTEGER;

-- AlterTable
ALTER TABLE "stores" ADD COLUMN     "image" TEXT;

-- CreateTable
CREATE TABLE "service_categories" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "parent_id" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_service_items" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "service_item_id" TEXT NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_service_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "service_categories_parent_id_sort_idx" ON "service_categories"("parent_id", "sort");

-- CreateIndex
CREATE INDEX "store_service_items_service_item_id_idx" ON "store_service_items"("service_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "store_service_items_store_id_service_item_id_key" ON "store_service_items"("store_id", "service_item_id");

-- CreateIndex
CREATE INDEX "skin_service_items_category_id_idx" ON "skin_service_items"("category_id");

-- AddForeignKey
ALTER TABLE "service_categories" ADD CONSTRAINT "service_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "service_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_service_items" ADD CONSTRAINT "store_service_items_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_service_items" ADD CONSTRAINT "store_service_items_service_item_id_fkey" FOREIGN KEY ("service_item_id") REFERENCES "skin_service_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skin_service_items" ADD CONSTRAINT "skin_service_items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "service_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
