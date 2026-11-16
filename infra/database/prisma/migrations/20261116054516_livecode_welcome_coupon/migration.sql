-- AlterTable
ALTER TABLE "live_codes" ADD COLUMN     "welcome_coupon_template_id" TEXT;

-- CreateIndex
CREATE INDEX "live_codes_welcome_coupon_template_id_idx" ON "live_codes"("welcome_coupon_template_id");

-- AddForeignKey
ALTER TABLE "live_codes" ADD CONSTRAINT "live_codes_welcome_coupon_template_id_fkey" FOREIGN KEY ("welcome_coupon_template_id") REFERENCES "coupon_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
