-- CreateEnum
CREATE TYPE "LlmCallStatus" AS ENUM ('SUCCESS', 'ERROR', 'TIMEOUT', 'ABORTED', 'DEGRADED');

-- CreateEnum
CREATE TYPE "LlmCallType" AS ENUM ('CHAT', 'CHAT_JSON', 'CHAT_WITH_TOOLS', 'CHAT_STREAM', 'AGENT_LOOP', 'EMBEDDING');

-- AlterTable
ALTER TABLE "llm_configs" ADD COLUMN     "input_price_per_1m" DOUBLE PRECISION,
ADD COLUMN     "output_price_per_1m" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "llm_call_logs" (
    "id" TEXT NOT NULL,
    "trace_id" TEXT NOT NULL,
    "scene_key" TEXT,
    "call_type" "LlmCallType" NOT NULL,
    "model" TEXT NOT NULL,
    "llm_config_id" TEXT,
    "status" "LlmCallStatus" NOT NULL DEFAULT 'SUCCESS',
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "prompt_chars" INTEGER,
    "completion_chars" INTEGER,
    "latencyMs" INTEGER,
    "errorClass" TEXT,
    "errorMsg" TEXT,
    "temperature" DOUBLE PRECISION,
    "max_tokens" INTEGER,
    "thinking_enabled" BOOLEAN,
    "turns" INTEGER,
    "refType" TEXT,
    "ref_id" TEXT,
    "day" TEXT NOT NULL,
    "props" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "llm_call_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "llm_call_logs_scene_key_created_at_idx" ON "llm_call_logs"("scene_key", "created_at");

-- CreateIndex
CREATE INDEX "llm_call_logs_status_created_at_idx" ON "llm_call_logs"("status", "created_at");

-- CreateIndex
CREATE INDEX "llm_call_logs_trace_id_idx" ON "llm_call_logs"("trace_id");

-- CreateIndex
CREATE INDEX "llm_call_logs_day_idx" ON "llm_call_logs"("day");

-- CreateIndex
CREATE INDEX "llm_call_logs_created_at_idx" ON "llm_call_logs"("created_at");
