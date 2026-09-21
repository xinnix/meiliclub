/*
  Warnings:

  - You are about to drop the column `isActive` on the `membership_levels` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "membership_levels" DROP COLUMN "isActive",
ADD COLUMN     "is_active" BOOLEAN NOT NULL DEFAULT true;
