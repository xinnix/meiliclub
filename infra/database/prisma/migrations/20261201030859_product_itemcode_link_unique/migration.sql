/*
  Warnings:

  - A unique constraint covering the columns `[itemcode_external_id]` on the table `products` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateIndex
CREATE UNIQUE INDEX "products_itemcode_external_id_key" ON "products"("itemcode_external_id");
