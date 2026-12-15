-- Chat reports: a worker reports a chat, and the report keeps a copy of the last messages.
-- AlterTable
ALTER TABLE "job_reports" ADD COLUMN     "applicationId" UUID,
ADD COLUMN     "chatCopy" JSONB;

-- CreateIndex
CREATE INDEX "job_reports_applicationId_idx" ON "job_reports"("applicationId");

-- AddForeignKey
ALTER TABLE "job_reports" ADD CONSTRAINT "job_reports_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "applications"("id") ON DELETE SET NULL ON UPDATE CASCADE;

