-- CreateEnum
CREATE TYPE "StoreGroupCodeStatus" AS ENUM ('ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "StoreGroupChatStatus" AS ENUM ('NORMAL', 'DISMISSED');

-- CreateTable
CREATE TABLE "store_group_codes" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "join_way_config_id" TEXT NOT NULL,
    "qr_url" TEXT,
    "remark" TEXT,
    "auto_create_room" BOOLEAN NOT NULL DEFAULT true,
    "room_base_name" TEXT,
    "room_base_id" INTEGER NOT NULL DEFAULT 1,
    "seed_chat_ids" JSONB NOT NULL DEFAULT '[]',
    "status" "StoreGroupCodeStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_group_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_group_chats" (
    "id" TEXT NOT NULL,
    "store_group_code_id" TEXT NOT NULL,
    "chat_id" TEXT NOT NULL,
    "name" TEXT,
    "owner_userid" TEXT,
    "member_count" INTEGER NOT NULL DEFAULT 0,
    "customer_count" INTEGER NOT NULL DEFAULT 0,
    "is_seed" BOOLEAN NOT NULL DEFAULT false,
    "status" "StoreGroupChatStatus" NOT NULL DEFAULT 'NORMAL',
    "synced_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_group_chats_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "store_group_codes_store_id_key" ON "store_group_codes"("store_id");

-- CreateIndex
CREATE UNIQUE INDEX "store_group_codes_state_key" ON "store_group_codes"("state");

-- CreateIndex
CREATE INDEX "store_group_codes_status_idx" ON "store_group_codes"("status");

-- CreateIndex
CREATE UNIQUE INDEX "store_group_chats_chat_id_key" ON "store_group_chats"("chat_id");

-- CreateIndex
CREATE INDEX "store_group_chats_store_group_code_id_idx" ON "store_group_chats"("store_group_code_id");

-- CreateIndex
CREATE INDEX "store_group_chats_status_idx" ON "store_group_chats"("status");

-- AddForeignKey
ALTER TABLE "store_group_codes" ADD CONSTRAINT "store_group_codes_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_group_codes" ADD CONSTRAINT "store_group_codes_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_group_codes" ADD CONSTRAINT "store_group_codes_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_group_chats" ADD CONSTRAINT "store_group_chats_store_group_code_id_fkey" FOREIGN KEY ("store_group_code_id") REFERENCES "store_group_codes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
