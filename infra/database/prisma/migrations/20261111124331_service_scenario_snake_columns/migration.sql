/*
  Warnings:

  - You are about to drop the column `bodyTemplate` on the `service_scenarios` table. All the data in the column will be lost.
  - You are about to drop the column `eventType` on the `service_scenarios` table. All the data in the column will be lost.
  - You are about to drop the column `internalNote` on the `service_scenarios` table. All the data in the column will be lost.
  - You are about to drop the column `offsetDays` on the `service_scenarios` table. All the data in the column will be lost.
  - You are about to drop the column `titleTemplate` on the `service_scenarios` table. All the data in the column will be lost.
  - You are about to drop the column `triggerKind` on the `service_scenarios` table. All the data in the column will be lost.
  - You are about to drop the column `windowDays` on the `service_scenarios` table. All the data in the column will be lost.
  - Added the required column `body_template` to the `service_scenarios` table without a default value. This is not possible if the table is not empty.
  - Added the required column `title_template` to the `service_scenarios` table without a default value. This is not possible if the table is not empty.
  - Added the required column `trigger_kind` to the `service_scenarios` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "service_scenarios" DROP COLUMN "bodyTemplate",
DROP COLUMN "eventType",
DROP COLUMN "internalNote",
DROP COLUMN "offsetDays",
DROP COLUMN "titleTemplate",
DROP COLUMN "triggerKind",
DROP COLUMN "windowDays",
ADD COLUMN     "body_template" TEXT NOT NULL,
ADD COLUMN     "event_type" TEXT,
ADD COLUMN     "internal_note" TEXT,
ADD COLUMN     "offset_days" INTEGER,
ADD COLUMN     "title_template" TEXT NOT NULL,
ADD COLUMN     "trigger_kind" TEXT NOT NULL,
ADD COLUMN     "window_days" INTEGER;
