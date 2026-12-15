import { prisma } from '../../db/prisma.js';
import { DAY_MS } from '../../lib/dates.js';
import { logger } from '../../lib/logger.js';
import { closeExpiredJobs } from '../jobs/job-expiry.service.js';

/** Ended logins and used-up email codes are kept this long (for "where am I logged in" and support). */
const KEEP_DAYS = 30;

/**
 * The once-a-day work. Run by Vercel Cron (GET /api/v1/internal/daily), or by hand with
 * `npm run daily`. Each task is safe to run again, so a repeated or missed run does no harm.
 */
export async function runDailyTasks() {
  const before = new Date(Date.now() - KEEP_DAYS * DAY_MS);

  const jobsClosed = await closeExpiredJobs();
  const { count: sessionsDeleted } = await prisma.session.deleteMany({
    where: { OR: [{ expiresAt: { lt: before } }, { revokedAt: { lt: before } }] },
  });
  const { count: codesDeleted } = await prisma.emailCode.deleteMany({ where: { expiresAt: { lt: before } } });

  const result = { jobsClosed, sessionsDeleted, codesDeleted };
  logger.info(result, 'Daily tasks done');
  return result;
}
