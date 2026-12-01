import { prisma } from '../../db/prisma.js';
import { DAY_MS, indiaLabel, todayInIndia } from '../../lib/dates.js';

/** How many weeks the "Applicants per week" chart shows. */
const WEEKS = 8;

interface JobRow {
  jobId: string;
  title: string;
  openings: number;
  isOpen: boolean;
  applied: number;
  shortlisted: number;
  interview: number;
  hired: number;
  withResume: number;
  /** Days from applying to hired, added up over the job's hires. */
  hireDays: number;
}

/**
 * One row per job. "Reached" a step = is there (or past it) now, or was at some time, so
 * people rejected or withdrawn later still count for the steps they reached.
 */
function jobRows(companyId: string) {
  return prisma.$queryRaw<JobRow[]>`
    SELECT j."id" AS "jobId", j."title", j."openings",
      (j."status" = 'active' AND NOT j."removedByAdmin") AS "isOpen",
      count(a."id")::int AS "applied",
      (count(*) FILTER (WHERE a."stage" IN ('shortlisted', 'interview', 'offer', 'hired') OR e."shortlisted"))::int AS "shortlisted",
      (count(*) FILTER (WHERE a."stage" IN ('interview', 'offer', 'hired') OR e."interview"))::int AS "interview",
      (count(*) FILTER (WHERE a."stage" = 'hired'))::int AS "hired",
      (count(*) FILTER (WHERE a."sentWith" = 'document'))::int AS "withResume",
      coalesce(sum(extract(epoch FROM greatest(coalesce(e."hiredAt", a."updatedAt") - a."createdAt", interval '0')) / 86400)
        FILTER (WHERE a."stage" = 'hired'), 0)::float AS "hireDays"
    FROM "jobs" j
    LEFT JOIN "applications" a ON a."jobId" = j."id"
    LEFT JOIN LATERAL (
      SELECT bool_or(ev."type" IN ('shortlisted', 'interview', 'offer', 'hired')) AS "shortlisted",
        bool_or(ev."type" IN ('interview', 'offer', 'hired')) AS "interview",
        max(ev."createdAt") FILTER (WHERE ev."type" = 'hired') AS "hiredAt"
      FROM "application_events" ev WHERE ev."applicationId" = a."id"
    ) e ON true
    WHERE j."companyId" = ${companyId}::uuid
    GROUP BY j."id"
    HAVING j."status" <> 'draft' OR count(a."id") > 0
    ORDER BY "applied" DESC, j."createdAt" DESC`;
}

/** Where applicants live. "odisha" and "Odisha " are one state, shown in its most common spelling. */
function stateRows(companyId: string) {
  return prisma.$queryRaw<{ state: string; count: number }[]>`
    SELECT mode() WITHIN GROUP (ORDER BY s."state") AS "state", count(*)::int AS "count"
    FROM (
      SELECT coalesce(nullif(trim(w."state"), ''), 'Not given') AS "state"
      FROM "applications" a
      JOIN "jobs" j ON j."id" = a."jobId"
      JOIN "worker_profiles" w ON w."userId" = a."workerId"
      WHERE j."companyId" = ${companyId}::uuid
    ) s
    GROUP BY lower(s."state")
    ORDER BY "count" DESC, "state"`;
}

/** Applicants in each of the last 8 weeks. Week 0 = today and the 6 days before it (India time). */
function weekRows(companyId: string, today: string) {
  return prisma.$queryRaw<{ weeksAgo: number; count: number }[]>`
    SELECT ((${today}::date - (a."createdAt" + interval '5 hours 30 minutes')::date) / 7)::int AS "weeksAgo",
      count(*)::int AS "count"
    FROM "applications" a
    JOIN "jobs" j ON j."id" = a."jobId"
    WHERE j."companyId" = ${companyId}::uuid
      AND (a."createdAt" + interval '5 hours 30 minutes')::date > ${today}::date - ${WEEKS * 7}::int
    GROUP BY 1`;
}

const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

/** Hiring numbers for HR (matches `EmployerAnalytics`). Counted in the database, so big companies are fine. */
export async function employerAnalytics(companyId: string) {
  const today = todayInIndia();
  const [jobs, byState, weeks] = await Promise.all([
    jobRows(companyId),
    stateRows(companyId),
    weekRows(companyId, today.toISOString().slice(0, 10)),
  ]);

  const sum = (rows: JobRow[], value: (row: JobRow) => number) =>
    rows.reduce((total, row) => total + value(row), 0);
  const totalApplicants = sum(jobs, (job) => job.applied);
  const hired = sum(jobs, (job) => job.hired);
  const open = jobs.filter((job) => job.isOpen);
  const perWeek = new Map(weeks.map((row) => [row.weeksAgo, row.count]));

  return {
    totalApplicants,
    hired,
    // Extra hires on one job don't fill the openings of another.
    fillRate: percent(
      sum(open, (job) => Math.min(job.hired, job.openings)),
      sum(open, (job) => job.openings),
    ),
    avgDaysToHire: hired ? Math.round((sum(jobs, (job) => job.hireDays) / hired) * 10) / 10 : null,
    resumeShare: percent(
      sum(jobs, (job) => job.withResume),
      totalApplicants,
    ),
    // Oldest first. The label is the last day of the week.
    applicantsPerWeek: Array.from({ length: WEEKS }, (_, i) => {
      const weeksAgo = WEEKS - 1 - i;
      const lastDay = new Date(today.getTime() - weeksAgo * 7 * DAY_MS);
      return { week: indiaLabel(lastDay, 'dayMonth'), count: perWeek.get(weeksAgo) ?? 0 };
    }),
    byState,
    byJob: jobs.map(({ jobId, title, openings, applied, shortlisted, interview, hired }) => ({
      jobId,
      title,
      openings,
      applied,
      shortlisted,
      interview,
      hired,
    })),
  };
}
