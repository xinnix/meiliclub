-- AlterTable
ALTER TABLE "live_codes" ADD COLUMN     "updated_by_id" TEXT;

-- AddForeignKey
ALTER TABLE "live_codes" ADD CONSTRAINT "live_codes_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;
