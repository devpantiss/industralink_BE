import { prisma } from '../../db/prisma.js';
import { Prisma } from '../../generated/prisma/client.js';
import { WORKING_DAYS_PER_MONTH } from '../../lib/catalog.js';
import { DAY_MS, indiaDayKey, todayInIndia } from '../../lib/dates.js';
import { STATE_NAMES, type StateName } from '../../lib/states.js';
import { TtlCache } from '../../lib/ttl-cache.js';
import type { GeoStatsFilters } from './admin.schemas.js';

/**
 * Numbers for the India map in the admin panel (plan steps M2.1–M2.4).
 *
 * What each number means (plan M0.3), the same on every screen:
 * - workers: worker accounts, not deleted, not blocked. Place = the worker's state.
 * - companies: companies that are not blocked; verifiedCompanies = approved by admin. Place = company address.
 * - jobs: open jobs by default (published, not removed, last date not passed, company approved);
 *   with jobs=all, every job ever published. Place = the work site. openings = sum of positions.
 * - applications and hires: placed at the job's work site. A hire = an application that reached
 *   "hired"; a worker hired twice counts twice (peopleHired counts each person once).
 * - Dates are days in India time. Workers and companies by sign-up date, jobs by publish date,
 *   applications by apply date, hires by the day they were hired.
 * - A state that is empty or not in the list is counted under "unknown", so totals always add up.
 */

/** "Jobs per 100 workers" needs at least this many workers, so tiny numbers don't give wild ratios. */
export const RATIO_MIN_WORKERS = 10;
const TOP = 5;
const MONTHS = 12;
const IST = 'Asia/Kolkata';

export interface PlaceCounts {
  workers: number;
  companies: number;
  verifiedCompanies: number;
  jobs: number;
  openings: number;
  applications: number;
  hires: number;
}

export interface StateRow extends PlaceCounts {
  state: StateName;
  /** null when the state has fewer than RATIO_MIN_WORKERS workers. */
  jobsPer100Workers: number | null;
}

const emptyCounts = (): PlaceCounts => ({
  workers: 0,
  companies: 0,
  verifiedCompanies: 0,
  jobs: 0,
  openings: 0,
  applications: 0,
  hires: 0,
});

// ── Filters → SQL ──

type Filters = Omit<GeoStatsFilters, 'refresh'>;

/** Start of the first day and start of the day after the last one, in India time. */
function dayRange(f: Filters) {
  const start = f.from ? new Date(`${f.from}T00:00:00+05:30`) : undefined;
  const end = f.to ? new Date(new Date(`${f.to}T00:00:00+05:30`).getTime() + DAY_MS) : undefined;
  return { start, end };
}

/** `AND column >= start AND column < end`, for the filters that are set. */
function inRange(column: Prisma.Sql, f: Filters) {
  const { start, end } = dayRange(f);
  return Prisma.sql`${start ? Prisma.sql`AND ${column} >= ${start}` : Prisma.empty}
    ${end ? Prisma.sql`AND ${column} < ${end}` : Prisma.empty}`;
}

const tradeIs = (column: Prisma.Sql, f: Filters) =>
  f.trade ? Prisma.sql`AND ${column} = ${f.trade}` : Prisma.empty;
const sectorIs = (column: Prisma.Sql, f: Filters) =>
  f.sector ? Prisma.sql`AND ${column} = ${f.sector}` : Prisma.empty;
const stateIs = (column: Prisma.Sql, state?: StateName) =>
  state ? Prisma.sql`AND ${column} = ${state}` : Prisma.empty;

/** Worker accounts that count: not deleted, not blocked. Needs `users u` joined to `worker_profiles w`. */
const countedWorkers = (f: Filters, state?: StateName) => Prisma.sql`
  u."role" = 'worker' AND u."deletedAt" IS NULL AND u."status" <> 'blocked'
  ${tradeIs(Prisma.sql`w."trade"`, f)} ${inRange(Prisma.sql`u."createdAt"`, f)} ${stateIs(Prisma.sql`w."state"`, state)}`;

/** Companies that count. Needs `companies c`. */
const countedCompanies = (f: Filters, state?: StateName) => Prisma.sql`
  c."status" <> 'blocked'
  ${sectorIs(Prisma.sql`c."sector"`, f)} ${inRange(Prisma.sql`c."createdAt"`, f)} ${stateIs(Prisma.sql`c."state"`, state)}`;

/** Jobs that count (open now, or every published one). Needs `jobs j` joined to `companies c`. */
const countedJobs = (f: Filters, state?: StateName) => Prisma.sql`
  ${
    f.jobs === 'open'
      ? Prisma.sql`j."status" = 'active' AND (j."deadline" IS NULL OR j."deadline" >= ${todayInIndia()}::date)`
      : Prisma.sql`j."status" IN ('active', 'closed')`
  }
  AND NOT j."removedByAdmin" AND c."verification" = 'approved' AND c."status" <> 'blocked'
  ${tradeIs(Prisma.sql`j."trade"`, f)} ${sectorIs(Prisma.sql`j."sector"`, f)}
  ${inRange(Prisma.sql`j."postedAt"`, f)} ${stateIs(Prisma.sql`j."state"`, state)}`;

/** Applications on published jobs, with the job's trade/sector. Needs `applications a` joined to `jobs j`. */
const jobFiltersForApplications = (f: Filters, state?: StateName) => Prisma.sql`
  j."status" <> 'draft'
  ${tradeIs(Prisma.sql`j."trade"`, f)} ${sectorIs(Prisma.sql`j."sector"`, f)} ${stateIs(Prisma.sql`j."state"`, state)}`;

/** The day an application was hired: its "hired" timeline entry, or its last update for older rows. */
const HIRED_AT = Prisma.sql`coalesce(
  (SELECT max(e."createdAt") FROM "application_events" e WHERE e."applicationId" = a."id" AND e."type" = 'hired'),
  a."updatedAt")`;

// ── Map: every state ──

type GroupRow = { state: string | null; count: number; extra: number };

async function countsByState(f: Filters) {
  const [workers, companies, jobs, applications, hires, people] = await Promise.all([
    prisma.$queryRaw<GroupRow[]>`
      SELECT w."state", count(*)::int AS "count", 0 AS "extra"
      FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
      WHERE ${countedWorkers(f)} GROUP BY w."state"`,
    prisma.$queryRaw<GroupRow[]>`
      SELECT c."state", count(*)::int AS "count", (count(*) FILTER (WHERE c."verification" = 'approved'))::int AS "extra"
      FROM "companies" c WHERE ${countedCompanies(f)} GROUP BY c."state"`,
    prisma.$queryRaw<GroupRow[]>`
      SELECT j."state", count(*)::int AS "count", coalesce(sum(j."openings"), 0)::int AS "extra"
      FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId"
      WHERE ${countedJobs(f)} GROUP BY j."state"`,
    prisma.$queryRaw<GroupRow[]>`
      SELECT j."state", count(*)::int AS "count", 0 AS "extra"
      FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId"
      WHERE ${jobFiltersForApplications(f)} ${inRange(Prisma.sql`a."createdAt"`, f)}
      GROUP BY j."state"`,
    prisma.$queryRaw<GroupRow[]>`
      SELECT j."state", count(*)::int AS "count", 0 AS "extra"
      FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId"
      WHERE a."stage" = 'hired' AND ${jobFiltersForApplications(f)} ${inRange(HIRED_AT, f)}
      GROUP BY j."state"`,
    prisma.$queryRaw<{ count: number }[]>`
      SELECT count(DISTINCT a."workerId")::int AS "count"
      FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId"
      WHERE a."stage" = 'hired' AND ${jobFiltersForApplications(f)} ${inRange(HIRED_AT, f)}`,
  ]);
  return { workers, companies, jobs, applications, hires, peopleHired: people[0]?.count ?? 0 };
}

const known = new Set<string>(STATE_NAMES);

/** Rows grouped by saved text → one entry per state, plus "unknown" for empty or unlisted text. */
function byState(groups: Awaited<ReturnType<typeof countsByState>>) {
  const states = new Map<StateName, PlaceCounts>(STATE_NAMES.map((name) => [name, emptyCounts()]));
  const unknown = emptyCounts();
  const at = (state: string | null) =>
    state && known.has(state) ? states.get(state as StateName)! : unknown;

  for (const row of groups.workers) at(row.state).workers += row.count;
  for (const row of groups.companies) {
    at(row.state).companies += row.count;
    at(row.state).verifiedCompanies += row.extra;
  }
  for (const row of groups.jobs) {
    at(row.state).jobs += row.count;
    at(row.state).openings += row.extra;
  }
  for (const row of groups.applications) at(row.state).applications += row.count;
  for (const row of groups.hires) at(row.state).hires += row.count;
  return { states, unknown };
}

const ratio = (counts: PlaceCounts) =>
  counts.workers >= RATIO_MIN_WORKERS ? Math.round((counts.jobs * 1000) / counts.workers) / 10 : null;

const COUNT_KEYS = Object.keys(emptyCounts()) as (keyof PlaceCounts)[];

/** Only the count fields of a row. */
const countsOf = (row: PlaceCounts): PlaceCounts =>
  Object.fromEntries(COUNT_KEYS.map((key) => [key, row[key]])) as unknown as PlaceCounts;

function sum(rows: PlaceCounts[]): PlaceCounts {
  const total = emptyCounts();
  for (const row of rows) for (const key of COUNT_KEYS) total[key] += row[key];
  return total;
}

const publicFilters = (f: Filters) => ({
  from: f.from ?? null,
  to: f.to ?? null,
  trade: f.trade ?? null,
  sector: f.sector ?? null,
  jobs: f.jobs,
});

async function loadGeoStats(f: Filters) {
  const groups = await countsByState(f);
  const { states, unknown } = byState(groups);
  const rows: StateRow[] = STATE_NAMES.map((state) => {
    const counts = states.get(state)!;
    return { state, ...counts, jobsPer100Workers: ratio(counts) };
  });
  return {
    asOf: new Date().toISOString(),
    filters: publicFilters(f),
    ratioMinWorkers: RATIO_MIN_WORKERS,
    totals: { ...sum([...rows, unknown]), peopleHired: groups.peopleHired },
    states: rows,
    unknown,
  };
}

export type GeoStats = Awaited<ReturnType<typeof loadGeoStats>>;

/** Answers kept for 5 minutes, per set of filters. */
const geoCache = new TtlCache<GeoStats>(5 * 60 * 1000);

const cacheKey = (f: Filters) => JSON.stringify(publicFilters(f));

/** GET /admin/stats/geo: every state (also those with 0), the unknown place and the totals. */
export function getGeoStats({ refresh, ...f }: GeoStatsFilters): Promise<GeoStats> {
  if (refresh) geoCache.clear();
  return geoCache.get(cacheKey(f), () => loadGeoStats(f));
}

// ── Side panel: one state ──

/** The last `count` months in India time as "YYYY-MM", oldest first, this month last. */
export function lastMonths(count: number, now = new Date()): string[] {
  const [year, month] = indiaDayKey(now).split('-').map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.UTC(year, month - 1 - (count - 1 - i), 1)).toISOString().slice(0, 7),
  );
}

type Named = { name: string; count: number };

async function stateDetails(f: Filters, state: StateName) {
  const allTime = { ...f, from: undefined, to: undefined };
  const months = lastMonths(MONTHS);
  const monthsStart = new Date(`${months[0]}-01T00:00:00+05:30`);
  const [
    tradesWanted,
    tradesAvailable,
    workerCities,
    jobCities,
    companies,
    jobFacts,
    workerGender,
    hireGender,
    workerMonths,
    companyMonths,
  ] = await Promise.all([
    // Positions open per trade (what companies want).
    prisma.$queryRaw<Named[]>`
        SELECT j."trade" AS "name", coalesce(sum(j."openings"), 0)::int AS "count"
        FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId"
        WHERE ${countedJobs(f, state)}
        GROUP BY j."trade" ORDER BY "count" DESC, "name" LIMIT ${TOP}::int`,
    // Workers per trade (what people can do).
    prisma.$queryRaw<Named[]>`
        SELECT w."trade" AS "name", count(*)::int AS "count"
        FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
        WHERE ${countedWorkers(f, state)} AND w."trade" IS NOT NULL
        GROUP BY w."trade" ORDER BY "count" DESC, "name" LIMIT ${TOP}::int`,
    // "angul" and "Angul " are one city, shown in its most common spelling.
    prisma.$queryRaw<Named[]>`
        SELECT mode() WITHIN GROUP (ORDER BY trim(w."city")) AS "name", count(*)::int AS "count"
        FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
        WHERE ${countedWorkers(f, state)} AND nullif(trim(w."city"), '') IS NOT NULL
        GROUP BY lower(trim(w."city")) ORDER BY "count" DESC, "name" LIMIT ${TOP}::int`,
    prisma.$queryRaw<Named[]>`
        SELECT mode() WITHIN GROUP (ORDER BY trim(j."city")) AS "name", count(*)::int AS "count"
        FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId"
        WHERE ${countedJobs(f, state)} AND nullif(trim(j."city"), '') IS NOT NULL
        GROUP BY lower(trim(j."city")) ORDER BY "count" DESC, "name" LIMIT ${TOP}::int`,
    // Companies hiring here (only approved ones are counted in jobs anyway).
    prisma.$queryRaw<{ id: string; name: string; jobs: number; openings: number }[]>`
        SELECT c."id", c."name", count(*)::int AS "jobs", coalesce(sum(j."openings"), 0)::int AS "openings"
        FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId"
        WHERE ${countedJobs(f, state)}
        GROUP BY c."id", c."name" ORDER BY "openings" DESC, "jobs" DESC, c."name" LIMIT ${TOP}::int`,
    // Pay as a monthly amount (daily pay × working days); jobs with no pay are left out, not counted as ₹0.
    prisma.$queryRaw<{ jobs: number; withPay: number; averagePay: number | null; pfEsi: number }[]>`
        SELECT count(*)::int AS "jobs",
          count(p."monthly")::int AS "withPay",
          round(avg(p."monthly"))::int AS "averagePay",
          (count(*) FILTER (WHERE 'pf_esi' = ANY(j."benefits")))::int AS "pfEsi"
        FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId"
        CROSS JOIN LATERAL (SELECT
          (CASE WHEN j."payMin" IS NOT NULL AND j."payMax" IS NOT NULL THEN (j."payMin" + j."payMax") / 2.0
                ELSE coalesce(j."payMin", j."payMax") END)
          * (CASE WHEN j."payPeriod" = 'day' THEN ${WORKING_DAYS_PER_MONTH}::int ELSE 1 END) AS "monthly") p
        WHERE ${countedJobs(f, state)}`,
    prisma.$queryRaw<Named[]>`
        SELECT coalesce(w."gender", 'not_given') AS "name", count(*)::int AS "count"
        FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
        WHERE ${countedWorkers(f, state)} GROUP BY 1`,
    prisma.$queryRaw<Named[]>`
        SELECT coalesce(w."gender", 'not_given') AS "name", count(*)::int AS "count"
        FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId" JOIN "worker_profiles" w ON w."userId" = a."workerId"
        WHERE a."stage" = 'hired' AND ${jobFiltersForApplications(f, state)} ${inRange(HIRED_AT, f)}
        GROUP BY 1`,
    // Sign-ups per month over the last 12 months (India time), whatever the date filter.
    prisma.$queryRaw<{ month: string; count: number }[]>`
      SELECT to_char(u."createdAt" AT TIME ZONE ${IST}, 'YYYY-MM') AS "month", count(*)::int AS "count"
      FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
      WHERE ${countedWorkers(allTime, state)} AND u."createdAt" >= ${monthsStart}
      GROUP BY 1`,
    prisma.$queryRaw<{ month: string; count: number }[]>`
      SELECT to_char(c."createdAt" AT TIME ZONE ${IST}, 'YYYY-MM') AS "month", count(*)::int AS "count"
      FROM "companies" c
      WHERE ${countedCompanies(allTime, state)} AND c."createdAt" >= ${monthsStart}
      GROUP BY 1`,
  ]);

  const facts = jobFacts[0] ?? { jobs: 0, withPay: 0, averagePay: null, pfEsi: 0 };
  const gender = (rows: Named[]) => {
    const count = (key: string) => rows.find((row) => row.name === key)?.count ?? 0;
    return {
      female: count('female'),
      male: count('male'),
      other: count('other'),
      notGiven: count('not_given'),
    };
  };

  return {
    tradesWanted,
    tradesAvailable,
    topCities: { workers: workerCities, jobs: jobCities },
    topCompanies: companies,
    /** Average monthly pay of jobs that show pay; null when none do. */
    pay: {
      averageMonthly: facts.withPay ? facts.averagePay : null,
      jobsWithPay: facts.withPay,
      jobs: facts.jobs,
    },
    pfEsi: { jobs: facts.pfEsi, of: facts.jobs },
    gender: { workers: gender(workerGender), hires: gender(hireGender) },
    signupsByMonth: months.map((month) => ({
      month,
      workers: workerMonths.find((row) => row.month === month)?.count ?? 0,
      companies: companyMonths.find((row) => row.month === month)?.count ?? 0,
    })),
  };
}

export type StateStats = Awaited<ReturnType<typeof loadStateStats>>;

async function loadStateStats(f: Filters, state: StateName) {
  // The counts come from the map numbers, so the panel always matches the map.
  const [map, details] = await Promise.all([getGeoStats({ ...f, refresh: false }), stateDetails(f, state)]);
  const row = map.states.find((s) => s.state === state)!;
  return {
    state,
    asOf: map.asOf,
    filters: map.filters,
    counts: countsOf(row),
    jobsPer100Workers: row.jobsPer100Workers,
    ratioMinWorkers: RATIO_MIN_WORKERS,
    ...details,
  };
}

const stateCache = new TtlCache<StateStats>(5 * 60 * 1000);

/** GET /admin/stats/geo/:state: the side panel for one state. */
export function getStateStats({ refresh, ...f }: GeoStatsFilters, state: StateName): Promise<StateStats> {
  if (refresh) clearStatsCache();
  return stateCache.get(`${state}|${cacheKey(f)}`, () => loadStateStats(f, state));
}

/** Forget every kept answer (tests, and after big data changes). */
export function clearStatsCache() {
  geoCache.clear();
  stateCache.clear();
}
