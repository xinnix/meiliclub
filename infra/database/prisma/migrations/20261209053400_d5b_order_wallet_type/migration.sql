-- CreateEnum
CREATE TYPE "OrderWalletType" AS ENUM ('CUSTOMER', 'STAFF');

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "staff_ext_id" INTEGER,
ADD COLUMN     "wallet_type" "OrderWalletType" NOT NULL DEFAULT 'CUSTOMER';

-- CreateIndex
CREATE INDEX "orders_staff_ext_id_idx" ON "orders"("staff_ext_id");

-- RenameIndex
ALTER INDEX "staff_points_accounts_identityType_identity_ext_id_key" RENAME TO "staff_points_accounts_identity_type_identity_ext_id_key";
