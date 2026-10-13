/*
  Warnings:

  - You are about to drop the column `redeemMethod` on the `external_orders` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "external_orders" DROP COLUMN "redeemMethod",
ADD COLUMN     "redeem_method" TEXT;
