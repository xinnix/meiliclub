-- CreateEnum
CREATE TYPE "KfRouteIntent" AS ENUM ('OFF_TOPIC', 'CONSULT', 'SALES', 'AFTERSALE', 'UNKNOWN');

-- AlterTable
ALTER TABLE "conversation_messages" ADD COLUMN     "route_intent" "KfRouteIntent";
