-- AlterTable
ALTER TABLE "agent_runs" ADD COLUMN     "event_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "agent_runs_trigger_id_event_id_key" ON "agent_runs"("trigger_id", "event_id");
