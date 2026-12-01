-- AlterTable
ALTER TABLE "itemcode_products" ADD COLUMN     "category_id" TEXT,
ADD COLUMN     "price" DECIMAL(12,2);

-- CreateTable
CREATE TABLE "itemcode_categories" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "buy_multiplier" DECIMAL(10,4) NOT NULL,
    "sale_multiplier" DECIMAL(10,4) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "remark" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "itemcode_categories_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "itemcode_categories_name_key" ON "itemcode_categories"("name");

-- CreateIndex
CREATE INDEX "itemcode_products_category_id_idx" ON "itemcode_products"("category_id");

-- AddForeignKey
ALTER TABLE "itemcode_products" ADD CONSTRAINT "itemcode_products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "itemcode_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
