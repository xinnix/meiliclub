-- AlterEnum
ALTER TYPE "CopilotTaskSourceType" ADD VALUE 'KF_ESCALATION';

-- AlterEnum
ALTER TYPE "CopilotTaskType" ADD VALUE 'ESCALATION';

-- AlterTable
ALTER TABLE "conversation_sessions" ADD COLUMN     "servicer_user_id" TEXT;

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "skills" TEXT;
