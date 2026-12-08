-- M3-C 顾客记忆 User 维度：contact_memories 双轨主体改造（contactId 可空 + userId 列）。
-- SQL 由 prisma migrate diff 生成（migrate dev 非交互环境不可用），内容与 schema diff 一字不差。
-- 双唯一索引：contactId/userId 均可空，PG NULL 不参与冲突，每行只落自己维度的键。

-- AlterTable
ALTER TABLE "contact_memories" ADD COLUMN     "user_id" TEXT,
ALTER COLUMN "contact_id" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "contact_memories_user_id_status_idx" ON "contact_memories"("user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "contact_memories_user_id_stable_key_key" ON "contact_memories"("user_id", "stable_key");

-- AddForeignKey
ALTER TABLE "contact_memories" ADD CONSTRAINT "contact_memories_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

