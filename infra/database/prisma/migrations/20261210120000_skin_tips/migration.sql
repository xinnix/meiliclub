-- CreateTable
CREATE TABLE "skin_tips" (
    "id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "skinTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "seasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "sort" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "skin_tips_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "skin_tips_content_key" ON "skin_tips"("content");

-- CreateIndex
CREATE INDEX "skin_tips_status_sort_idx" ON "skin_tips"("status", "sort");

-- AddForeignKey
ALTER TABLE "skin_tips" ADD CONSTRAINT "skin_tips_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

