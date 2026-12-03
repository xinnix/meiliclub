-- CreateTable
CREATE TABLE "staff_accounts" (
    "id" TEXT NOT NULL,
    "staff_ext_id" INTEGER NOT NULL,
    "admin_ext_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "brand_id" INTEGER NOT NULL,
    "brand_name" TEXT NOT NULL,
    "dealer_id" INTEGER NOT NULL,
    "dealer_name" TEXT NOT NULL,
    "is_store" BOOLEAN NOT NULL,
    "dealer_path" JSONB NOT NULL,
    "roles" JSONB NOT NULL,
    "identities" JSONB NOT NULL,
    "scope" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_accounts_staff_ext_id_key" ON "staff_accounts"("staff_ext_id");

-- CreateIndex
CREATE INDEX "staff_accounts_is_active_idx" ON "staff_accounts"("is_active");
