/*
  Warnings:

  - You are about to drop the `agent_pipelines` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "agent_pipelines" DROP CONSTRAINT "agent_pipelines_created_by_id_fkey";

-- DropForeignKey
ALTER TABLE "agent_pipelines" DROP CONSTRAINT "agent_pipelines_updated_by_id_fkey";

-- DropTable
DROP TABLE "agent_pipelines";
