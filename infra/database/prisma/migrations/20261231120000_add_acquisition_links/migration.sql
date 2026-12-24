-- CreateEnum
CREATE TYPE "AcquisitionLinkStatus" AS ENUM ('ACTIVE', 'DELETED');

-- CreateTable
CREATE TABLE "acquisition_links" (
    "id" TEXT NOT NULL,
    "link_id" TEXT NOT NULL,
    "link_name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "customer_channel" TEXT NOT NULL,
    "campaign_name" TEXT,
    "skip_verify" BOOLEAN NOT NULL DEFAULT true,
    "mark_source" BOOLEAN NOT NULL DEFAULT true,
    "range_userids" JSONB NOT NULL DEFAULT '[]',
    "range_dept_ids" JSONB NOT NULL DEFAULT '[]',
    "priority_type" INTEGER,
    "priority_userids" JSONB,
    "status" "AcquisitionLinkStatus" NOT NULL DEFAULT 'ACTIVE',
    "status_reason" TEXT,
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "acquisition_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "acquisition_links_link_id_key" ON "acquisition_links"("link_id");

-- CreateIndex
CREATE UNIQUE INDEX "acquisition_links_customer_channel_key" ON "acquisition_links"("customer_channel");

-- CreateIndex
CREATE INDEX "acquisition_links_status_idx" ON "acquisition_links"("status");

-- CreateIndex
CREATE INDEX "acquisition_links_campaign_name_idx" ON "acquisition_links"("campaign_name");

-- AddForeignKey
ALTER TABLE "acquisition_links" ADD CONSTRAINT "acquisition_links_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "acquisition_links" ADD CONSTRAINT "acquisition_links_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;
