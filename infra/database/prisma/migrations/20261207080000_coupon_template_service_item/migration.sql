-- AlterTable
ALTER TABLE "coupon_templates" ADD COLUMN "service_item_id" TEXT;

-- CreateIndex
CREATE INDEX "coupon_templates_service_item_id_idx" ON "coupon_templates"("service_item_id");

-- AddForeignKey
ALTER TABLE "coupon_templates" ADD CONSTRAINT "coupon_templates_service_item_id_fkey" FOREIGN KEY ("service_item_id") REFERENCES "skin_service_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
