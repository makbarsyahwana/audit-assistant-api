-- AlterTable
ALTER TABLE "query_logs" ADD COLUMN     "abstain_reason" TEXT,
ADD COLUMN     "abstained" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "query_logs_engagement_id_abstained_created_at_idx" ON "query_logs"("engagement_id", "abstained", "created_at");
