-- CreateEnum
CREATE TYPE "ContactWindow" AS ENUM ('ANYTIME', 'MORNING', 'AFTERNOON', 'EVENING');

-- CreateEnum
CREATE TYPE "UserServiceReminderType" AS ENUM ('LOGISTICS_SHIPPED', 'LOGISTICS_DELIVERED', 'REPURCHASE_WINDOW', 'ADVISOR_ACTION');

-- CreateTable
CREATE TABLE "user_service_profiles" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "preferences" JSONB,
    "onboarded_at" TIMESTAMP(3),
    "ai_personalization" BOOLEAN NOT NULL DEFAULT true,
    "contact_window" "ContactWindow" NOT NULL DEFAULT 'ANYTIME',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_service_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_service_reminders" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" "UserServiceReminderType" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link_path" TEXT,
    "source_type" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "visible_from" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3),
    "read_at" TIMESTAMP(3),
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_service_reminders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_service_profiles_user_id_key" ON "user_service_profiles"("user_id");

-- CreateIndex
CREATE INDEX "user_service_reminders_user_id_read_at_idx" ON "user_service_reminders"("user_id", "read_at");

-- CreateIndex
CREATE UNIQUE INDEX "user_service_reminders_type_source_id_key" ON "user_service_reminders"("type", "source_id");

-- AddForeignKey
ALTER TABLE "user_service_profiles" ADD CONSTRAINT "user_service_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_service_reminders" ADD CONSTRAINT "user_service_reminders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
