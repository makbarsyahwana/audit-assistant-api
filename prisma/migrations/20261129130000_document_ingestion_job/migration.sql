-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "ingestion_error" TEXT,
ADD COLUMN     "rag_job_id" TEXT;
