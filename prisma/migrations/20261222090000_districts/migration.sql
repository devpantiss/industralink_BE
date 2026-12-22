-- Districts for workers and jobs (Odisha only for now, plan M7). Both optional, so old rows stay valid.
-- AlterTable
ALTER TABLE "worker_profiles" ADD COLUMN     "district" TEXT;

-- AlterTable
ALTER TABLE "jobs" ADD COLUMN     "district" TEXT;
