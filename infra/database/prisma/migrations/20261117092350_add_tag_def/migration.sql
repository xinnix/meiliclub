-- CreateEnum
CREATE TYPE "TagDefStatus" AS ENUM ('ACTIVE', 'PENDING');

-- CreateEnum
CREATE TYPE "TagDefOrigin" AS ENUM ('MANUAL', 'AI', 'CORP');

-- CreateTable
CREATE TABLE "tag_defs" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "TagDefStatus" NOT NULL DEFAULT 'ACTIVE',
    "origin" "TagDefOrigin" NOT NULL DEFAULT 'MANUAL',
    "note" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tag_defs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tag_defs_name_key" ON "tag_defs"("name");

-- CreateIndex
CREATE INDEX "tag_defs_status_idx" ON "tag_defs"("status");

-- AddForeignKey
ALTER TABLE "tag_defs" ADD CONSTRAINT "tag_defs_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;
