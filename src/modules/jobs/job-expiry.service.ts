import { prisma } from '../../db/prisma.js';
import { todayInIndia } from '../../lib/dates.js';
import { type NewNotification, notify } from '../notifications/notification.service.js';

/**
 * Closes live jobs whose last date to apply has passed (India time), and tells the
 * company's HR users. Workers stopped seeing these jobs at midnight already
 * (see openJobWhere); this makes the HR side match. Safe to run more than once a day.
 */
export async function closeExpiredJobs(): Promise<number> {
  // One statement, so a job HR extends at the same moment is either closed or not, never half.
  const expired = await prisma.job.updateManyAndReturn({
    where: { status: 'active', deadline: { lt: todayInIndia() } },
    data: { status: 'closed' },
    select: { id: true, title: true, companyId: true },
  });
  if (!expired.length) return 0;

  const hrUsers = await prisma.user.findMany({
    where: {
      companyId: { in: [...new Set(expired.map((job) => job.companyId))] },
      role: 'employer',
      deletedAt: null,
      status: { not: 'blocked' },
    },
    select: { id: true, companyId: true },
  });
  const notices: NewNotification[] = expired.flatMap((job) =>
    hrUsers
      .filter((hr) => hr.companyId === job.companyId)
      .map((hr) => ({
        userId: hr.id,
        title: 'Job closed',
        body: `${job.title} closed because its last date to apply has passed. To take more applications, reopen it with a later date.`,
        link: `/employer/jobs/${job.id}`,
      })),
  );
  await notify(notices);
  return expired.length;
}
