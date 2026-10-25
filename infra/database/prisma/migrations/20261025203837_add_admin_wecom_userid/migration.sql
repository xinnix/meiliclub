-- AlterTable: 经营洞察智能机器人身份映射（企微成员 userid → Admin）
ALTER TABLE "admins" ADD COLUMN     "wecom_userid" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "admins_wecom_userid_key" ON "admins"("wecom_userid");
