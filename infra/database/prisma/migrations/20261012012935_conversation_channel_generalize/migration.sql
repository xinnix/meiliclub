-- CreateEnum
CREATE TYPE "ConversationChannel" AS ENUM ('WECHAT_KF', 'MINIAPP');

-- DropForeignKey
ALTER TABLE "conversation_sessions" DROP CONSTRAINT "conversation_sessions_contact_id_fkey";

-- AlterTable
ALTER TABLE "conversation_messages" ADD COLUMN     "contextRef" JSONB;

-- AlterTable
ALTER TABLE "conversation_sessions" ADD COLUMN     "anonId" TEXT,
ADD COLUMN     "channel" "ConversationChannel" NOT NULL DEFAULT 'WECHAT_KF',
ADD COLUMN     "contextRef" JSONB,
ADD COLUMN     "user_id" TEXT,
ALTER COLUMN "contact_id" DROP NOT NULL,
ALTER COLUMN "open_kf_id" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "conversation_sessions" ADD CONSTRAINT "conversation_sessions_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_sessions" ADD CONSTRAINT "conversation_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
