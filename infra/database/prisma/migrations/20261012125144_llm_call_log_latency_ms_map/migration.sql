/*
  Warnings:

  - You are about to drop the column `latencyMs` on the `llm_call_logs` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "llm_call_logs" DROP COLUMN "latencyMs",
ADD COLUMN     "latency_ms" INTEGER;
