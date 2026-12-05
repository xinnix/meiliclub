-- AlterTable
ALTER TABLE "products" ADD COLUMN     "beauty_meta" JSONB;

-- CreateTable
CREATE TABLE "skin_reports" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'SOFT',
    "metrics" JSONB NOT NULL,
    "skin_type" TEXT NOT NULL,
    "concerns" JSONB NOT NULL,
    "summary" TEXT NOT NULL,
    "advice" JSONB NOT NULL,
    "answers" JSONB,
    "photo_url" TEXT,
    "consent_at" TIMESTAMP(3),
    "recommend" JSONB,
    "reported_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "skin_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "skin_service_items" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "description" TEXT,
    "duration_min" INTEGER,
    "price_fen" INTEGER NOT NULL,
    "cover_image" TEXT,
    "concerns" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "sort" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "skin_service_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "skin_reports_user_id_reported_at_idx" ON "skin_reports"("user_id", "reported_at");

-- AddForeignKey
ALTER TABLE "skin_reports" ADD CONSTRAINT "skin_reports_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skin_service_items" ADD CONSTRAINT "skin_service_items_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skin_service_items" ADD CONSTRAINT "skin_service_items_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;
