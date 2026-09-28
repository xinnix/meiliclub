-- DropIndex
DROP INDEX "wecom_configs_corpId_agentId_key";

-- AlterTable
ALTER TABLE "wecom_configs" DROP COLUMN "agentId",
DROP COLUMN "secret";

