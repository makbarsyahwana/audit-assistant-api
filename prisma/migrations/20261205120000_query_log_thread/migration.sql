-- Chat history: which conversation each question belongs to, and the
-- citations shown with the answer.
ALTER TABLE "query_logs" ADD COLUMN "thread_id" TEXT;
ALTER TABLE "query_logs" ADD COLUMN "citations" JSONB;

CREATE INDEX "query_logs_user_id_engagement_id_thread_id_idx" ON "query_logs"("user_id", "engagement_id", "thread_id");
