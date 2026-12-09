-- CreateEnum
CREATE TYPE "StaffPointsLedgerType" AS ENUM ('EARN', 'REVOKE', 'IMPORT', 'REDEEM');

-- CreateEnum
CREATE TYPE "StaffPointsSourceType" AS ENUM ('VERIFY', 'ACTIVATE', 'RETURN');

-- CreateTable
CREATE TABLE "staff_points_accounts" (
    "id" TEXT NOT NULL,
    "identity_type" TEXT NOT NULL,
    "identity_ext_id" INTEGER NOT NULL,
    "brand_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "balance" INTEGER NOT NULL DEFAULT 0,
    "total_earned" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_points_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_points_ledgers" (
    "id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "type" "StaffPointsLedgerType" NOT NULL,
    "amount" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "credential_id" TEXT,
    "source_type" "StaffPointsSourceType",
    "source_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_points_ledgers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "staff_points_accounts_brand_id_idx" ON "staff_points_accounts"("brand_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_points_accounts_identityType_identity_ext_id_key" ON "staff_points_accounts"("identity_type", "identity_ext_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_points_ledgers_credential_id_key" ON "staff_points_ledgers"("credential_id");

-- CreateIndex
CREATE INDEX "staff_points_ledgers_account_id_created_at_idx" ON "staff_points_ledgers"("account_id", "created_at");

-- AddForeignKey
ALTER TABLE "staff_points_ledgers" ADD CONSTRAINT "staff_points_ledgers_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "staff_points_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
