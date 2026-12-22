import { prisma } from '../../db/prisma.js';
import { Prisma } from '../../generated/prisma/client.js';
import { WORKING_DAYS_PER_MONTH } from '../../lib/catalog.js';
import { STATE_NAMES } from '../../lib/states.js';
import { TtlCache } from '../../lib/ttl-cache.js';
import type { GeoStatsFilters } from './admin.schemas.js';
import {
  HIRED_AT,
  cacheKey,
  clearStatsCache,
  countedJobs,
  countedWorkers,
  inRange,
  jobFiltersForApplications,
  publicFilters,
  registerStatsCache,
  sectorIs,
  tradeIs,
  type Filters,
} from './geo-stats.service.js';

/**
 * Impact numbers for the admin map page and the one-page PDF (plan step M6.1).
 * Same filters and the same counting rules as the map (plan M0.3), so the numbers agree.
 *
 * Every share comes with what it is based on ("12 of 40 hires"). When it is based on fewer
 * than MIN_SAMPLE, the share is null and the screen says "Not enough data yet", so 1 of 1
 * never shows as a proud 100%.
 */

/** Smallest group a share, median or average is shown for. */
export const MIN_SAMPLE = 5;
/** Smallest group per trade in "pay offered vs expected". */
const MIN_PER_TRADE = 3;
const TOP_TRADES = 5;

/** count of `of`, as a percentage with one decimal, or null when `of` is too small. */
export function share(count: number, of: number): number | null {
  return of >= MIN_SAMPLE ? Math.round((count * 1000) / of) / 10 : null;
}

/** A median that is only shown for big enough groups. */
const enough = (value: number | null, basedOn: number) =>
  basedOn >= MIN_SAMPLE && value !== null ? value : null;

/** Pay offered by a job, as a monthly amount: middle of the range, daily pay × working days. */
const MONTHLY_PAY = Prisma.sql`(CASE
  WHEN j."payMin" IS NOT NULL AND j."payMax" IS NOT NULL THEN (j."payMin" + j."payMax") / 2.0
  ELSE coalesce(j."payMin", j."payMax") END)
  * (CASE WHEN j."payPeriod" = 'day' THEN ${WORKING_DAYS_PER_MONTH}::int ELSE 1 END)`;

/** Removed by an admin for asking workers for money (the first reason in the admin list). */
const FEE_REASON = 'Asks workers for money%';

type Num = number | null;

async function loadImpact(f: Filters) {
  const hiredWhere = Prisma.sql`a."stage" = 'hired' AND ${jobFiltersForApplications(f)} ${inRange(HIRED_AT, f)}`;

  const [hiring, place, gender, jobFacts, safety, payOverall, payByTrade, fees, reports] = await Promise.all([
    // Hires, people hired and the median days from applying to hired.
    prisma.$queryRaw<{ hires: number; people: number; medianDays: Num }[]>`
        SELECT count(*)::int AS "hires",
          count(DISTINCT a."workerId")::int AS "people",
          (percentile_cont(0.5) WITHIN GROUP (
            ORDER BY greatest(0, extract(epoch FROM (${HIRED_AT} - a."createdAt")) / 86400)))::float AS "medianDays"
        FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId"
        WHERE ${hiredWhere}`,
    // Hired close to home: the worker's home state and town vs the work site.
    prisma.$queryRaw<{ sameTown: number; sameState: number; otherState: number }[]>`
        SELECT
          (count(*) FILTER (WHERE w."state" = j."state"
            AND lower(trim(w."city")) = lower(trim(j."city"))))::int AS "sameTown",
          (count(*) FILTER (WHERE w."state" = j."state"))::int AS "sameState",
          (count(*) FILTER (WHERE w."state" <> j."state"))::int AS "otherState"
        FROM "applications" a
          JOIN "jobs" j ON j."id" = a."jobId"
          JOIN "worker_profiles" w ON w."userId" = a."workerId"
        WHERE ${hiredWhere}
          AND w."state" = ANY(${[...STATE_NAMES]}::text[]) AND j."state" = ANY(${[...STATE_NAMES]}::text[])`,
    // Women among workers and among hires (only people who told us their gender count).
    prisma.$queryRaw<{ group: string; women: number; told: number; notGiven: number }[]>`
        SELECT 'workers' AS "group",
          (count(*) FILTER (WHERE w."gender" = 'female'))::int AS "women",
          (count(*) FILTER (WHERE w."gender" IS NOT NULL))::int AS "told",
          (count(*) FILTER (WHERE w."gender" IS NULL))::int AS "notGiven"
        FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
        WHERE ${countedWorkers(f)}
        UNION ALL
        SELECT 'hires',
          (count(*) FILTER (WHERE w."gender" = 'female'))::int,
          (count(*) FILTER (WHERE w."gender" IS NOT NULL))::int,
          (count(*) FILTER (WHERE w."gender" IS NULL))::int
        FROM "applications" a
          JOIN "jobs" j ON j."id" = a."jobId"
          JOIN "worker_profiles" w ON w."userId" = a."workerId"
        WHERE ${hiredWhere}`,
    // PF/ESI on counted jobs.
    prisma.$queryRaw<{ jobs: number; pfEsi: number }[]>`
        SELECT count(*)::int AS "jobs",
          (count(*) FILTER (WHERE 'pf_esi' = ANY(j."benefits")))::int AS "pfEsi"
        FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId"
        WHERE ${countedJobs(f)}`,
    // Safety training among counted workers.
    prisma.$queryRaw<{ workers: number; trained: number; medianHours: Num }[]>`
        SELECT count(*)::int AS "workers",
          (count(*) FILTER (WHERE w."safetyTrainingHours" > 0))::int AS "trained",
          (percentile_cont(0.5) WITHIN GROUP (ORDER BY w."safetyTrainingHours")
            FILTER (WHERE w."safetyTrainingHours" > 0))::float AS "medianHours"
        FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
        WHERE ${countedWorkers(f)}`,
    // Pay offered (jobs that show pay) vs pay expected (workers who said), whole country.
    prisma.$queryRaw<{ offered: Num; jobs: number; expected: Num; workers: number }[]>`
        SELECT
          (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY ${MONTHLY_PAY})
             FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId"
             WHERE ${countedJobs(f)} AND coalesce(j."payMin", j."payMax") IS NOT NULL)::float AS "offered",
          (SELECT count(*) FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId"
             WHERE ${countedJobs(f)} AND coalesce(j."payMin", j."payMax") IS NOT NULL)::int AS "jobs",
          (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY w."expectedPay")
             FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
             WHERE ${countedWorkers(f)} AND w."expectedPay" > 0)::float AS "expected",
          (SELECT count(*) FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
             WHERE ${countedWorkers(f)} AND w."expectedPay" > 0)::int AS "workers"`,
    // The same per trade, for trades with enough jobs and workers on both sides.
    prisma.$queryRaw<{ trade: string; offered: number; jobs: number; expected: number; workers: number }[]>`
        WITH offered AS (
          SELECT j."trade", percentile_cont(0.5) WITHIN GROUP (ORDER BY ${MONTHLY_PAY}) AS "pay", count(*)::int AS "n"
          FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId"
          WHERE ${countedJobs(f)} AND coalesce(j."payMin", j."payMax") IS NOT NULL
          GROUP BY j."trade"),
        expected AS (
          SELECT w."trade", percentile_cont(0.5) WITHIN GROUP (ORDER BY w."expectedPay") AS "pay", count(*)::int AS "n"
          FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
          WHERE ${countedWorkers(f)} AND w."expectedPay" > 0 AND w."trade" IS NOT NULL
          GROUP BY w."trade")
        SELECT o."trade", round(o."pay")::int AS "offered", o."n" AS "jobs",
          round(e."pay")::int AS "expected", e."n" AS "workers"
        FROM offered o JOIN expected e ON e."trade" = o."trade"
        WHERE o."n" >= ${MIN_PER_TRADE}::int AND e."n" >= ${MIN_PER_TRADE}::int
        ORDER BY (o."n" + e."n") DESC, o."trade" LIMIT ${TOP_TRADES}::int`,
    // Jobs taken down for asking workers for money: by the admin reason, or a report about it.
    prisma.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS "count"
        FROM "jobs" j
        WHERE j."removedByAdmin"
          AND (j."removedReason" ILIKE ${FEE_REASON}
            OR EXISTS (SELECT 1 FROM "job_reports" r
                       WHERE r."jobId" = j."id" AND r."reason" = 'asks_money' AND r."status" = 'job_removed'))
          ${tradeIs(Prisma.sql`j."trade"`, f)} ${sectorIs(Prisma.sql`j."sector"`, f)}
          ${inRange(Prisma.sql`j."updatedAt"`, f)}`,
    // Reports from workers: how many, how many handled, and how fast.
    prisma.$queryRaw<{ total: number; handled: number; medianHours: Num }[]>`
        SELECT count(*)::int AS "total",
          (count(*) FILTER (WHERE r."status" <> 'open'))::int AS "handled",
          (percentile_cont(0.5) WITHIN GROUP (
            ORDER BY extract(epoch FROM (r."resolvedAt" - r."createdAt")) / 3600)
            FILTER (WHERE r."status" <> 'open' AND r."resolvedAt" IS NOT NULL))::float AS "medianHours"
        FROM "job_reports" r JOIN "jobs" j ON j."id" = r."jobId"
        WHERE TRUE ${tradeIs(Prisma.sql`j."trade"`, f)} ${sectorIs(Prisma.sql`j."sector"`, f)}
          ${inRange(Prisma.sql`r."createdAt"`, f)}`,
  ]);

  const h = hiring[0] ?? { hires: 0, people: 0, medianDays: null };
  const p = place[0] ?? { sameTown: 0, sameState: 0, otherState: 0 };
  const placed = p.sameState + p.otherState;
  const genderOf = (group: string) => {
    const row = gender.find((g) => g.group === group) ?? { women: 0, told: 0, notGiven: 0 };
    return { women: row.women, of: row.told, share: share(row.women, row.told), notGiven: row.notGiven };
  };
  const jf = jobFacts[0] ?? { jobs: 0, pfEsi: 0 };
  const sf = safety[0] ?? { workers: 0, trained: 0, medianHours: null };
  const pay = payOverall[0] ?? { offered: null, jobs: 0, expected: null, workers: 0 };
  const rp = reports[0] ?? { total: 0, handled: 0, medianHours: null };
  const round1 = (v: Num) => (v === null ? null : Math.round(v * 10) / 10);
  const roundPay = (v: Num) => (v === null ? null : Math.round(v / 100) * 100);

  return {
    asOf: new Date().toISOString(),
    filters: publicFilters(f),
    minSample: MIN_SAMPLE,
    /** SDG 8: decent work and economic growth. */
    decentWork: {
      hires: h.hires,
      peopleHired: h.people,
      daysToHire: { median: round1(enough(h.medianDays, h.hires)), basedOn: h.hires },
      pfEsi: { count: jf.pfEsi, of: jf.jobs, share: share(jf.pfEsi, jf.jobs) },
      safetyTraining: {
        count: sf.trained,
        of: sf.workers,
        share: share(sf.trained, sf.workers),
        medianHours: round1(enough(sf.medianHours, sf.trained)),
      },
      pay: {
        offered: roundPay(enough(pay.offered, pay.jobs)),
        offeredBasedOn: pay.jobs,
        expected: roundPay(enough(pay.expected, pay.workers)),
        expectedBasedOn: pay.workers,
        byTrade: payByTrade,
      },
    },
    /** SDG 5: gender equality. */
    gender: { workers: genderOf('workers'), hires: genderOf('hires') },
    /** SDG 10: reduced inequalities (work near home, protection from fraud). */
    fairAccess: {
      closeToHome: {
        sameTown: p.sameTown,
        sameState: p.sameState,
        otherState: p.otherState,
        of: placed,
        shareSameState: share(p.sameState, placed),
      },
      feeJobsRemoved: fees[0]?.count ?? 0,
      reports: {
        total: rp.total,
        handled: rp.handled,
        open: rp.total - rp.handled,
        medianHoursToHandle: round1(enough(rp.medianHours, rp.handled)),
      },
    },
  };
}

export type ImpactStats = Awaited<ReturnType<typeof loadImpact>>;

const impactCache = new TtlCache<ImpactStats>(5 * 60 * 1000);
registerStatsCache(impactCache);

/** GET /admin/stats/impact: impact numbers for the same filters as the map. */
export function getImpactStats({ refresh, ...f }: GeoStatsFilters): Promise<ImpactStats> {
  if (refresh) clearStatsCache();
  return impactCache.get(cacheKey(f), () => loadImpact(f));
}
