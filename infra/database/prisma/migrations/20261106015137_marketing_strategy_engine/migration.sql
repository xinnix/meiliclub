-- CreateTable
CREATE TABLE "marketing_strategies" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "trigger_event_type" TEXT NOT NULL,
    "subject_type" TEXT NOT NULL,
    "audienceSpec" JSONB,
    "decision_mode" TEXT NOT NULL DEFAULT 'RULE',
    "action" TEXT NOT NULL,
    "grant_points_amount" INTEGER,
    "coupon_template_id" TEXT,
    "ai_allow_template_switch" BOOLEAN NOT NULL DEFAULT false,
    "ruleParams" JSONB,
    "aiPrompt" TEXT,
    "frequencyCap" JSONB,
    "status" TEXT NOT NULL DEFAULT 'ENABLED',
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "marketing_strategies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing_runs" (
    "id" TEXT NOT NULL,
    "strategy_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" TEXT NOT NULL,
    "decision_mode" TEXT NOT NULL,
    "decision" JSONB,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "grant_ref" TEXT,
    "handled_by" TEXT,
    "handled_at" TIMESTAMP(3),
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "marketing_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "marketing_strategies_status_trigger_event_type_idx" ON "marketing_strategies"("status", "trigger_event_type");

-- CreateIndex
CREATE INDEX "marketing_strategies_deleted_at_idx" ON "marketing_strategies"("deleted_at");

-- CreateIndex
CREATE INDEX "marketing_runs_status_created_at_idx" ON "marketing_runs"("status", "created_at");

-- CreateIndex
CREATE INDEX "marketing_runs_strategy_id_subject_id_created_at_idx" ON "marketing_runs"("strategy_id", "subject_id", "created_at");

-- CreateIndex
CREATE INDEX "marketing_runs_subject_type_subject_id_idx" ON "marketing_runs"("subject_type", "subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "marketing_runs_strategy_id_event_id_key" ON "marketing_runs"("strategy_id", "event_id");

-- AddForeignKey
ALTER TABLE "marketing_strategies" ADD CONSTRAINT "marketing_strategies_coupon_template_id_fkey" FOREIGN KEY ("coupon_template_id") REFERENCES "coupon_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing_strategies" ADD CONSTRAINT "marketing_strategies_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing_strategies" ADD CONSTRAINT "marketing_strategies_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing_runs" ADD CONSTRAINT "marketing_runs_strategy_id_fkey" FOREIGN KEY ("strategy_id") REFERENCES "marketing_strategies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
