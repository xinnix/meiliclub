/*
  Warnings:

  - You are about to drop the column `errorClass` on the `llm_call_logs` table. All the data in the column will be lost.
  - You are about to drop the column `errorMsg` on the `llm_call_logs` table. All the data in the column will be lost.
  - You are about to drop the column `refType` on the `llm_call_logs` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "llm_call_logs" DROP COLUMN "errorClass",
DROP COLUMN "errorMsg",
DROP COLUMN "refType",
ADD COLUMN     "error_class" TEXT,
ADD COLUMN     "error_msg" TEXT,
ADD COLUMN     "ref_type" TEXT;
