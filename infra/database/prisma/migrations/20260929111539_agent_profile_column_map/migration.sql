/*
  Warnings:

  - You are about to drop the column `fallbackText` on the `agent_profiles` table. All the data in the column will be lost.
  - You are about to drop the column `personaPrompt` on the `agent_profiles` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "agent_profiles" DROP COLUMN "fallbackText",
DROP COLUMN "personaPrompt",
ADD COLUMN     "fallback_text" TEXT,
ADD COLUMN     "persona_prompt" TEXT;
