import { prisma } from '../../db/prisma.js';
import { Prisma } from '../../generated/prisma/client.js';
import { TRADES, WORKING_DAYS_PER_MONTH } from '../../lib/catalog.js';
import { DISTRICT_STATE, ODISHA_DISTRICTS } from '../../lib/districts.js';
import { STATE_NAMES } from '../../lib/states.js';
import { TtlCache } from '../../lib/ttl-cache.js';
import type { GeoStatsFilters } from './admin.schemas.js';
import {
  cacheKey,
  clearStatsCache,
  countedJobs,
  countedWorkers,
  type Filters,
  HIRED_AT,
  inRange,
  jobFiltersForApplications,
  lastMonths,
  publicFilters,
  registerStatsCache,
} from './geo-stats.service.js';

/**
 * Numbers by trade for the admin "Trades" page: every trade side by side, and one trade in
 * full (who hired, where the hired workers come from, the hiring steps, the map).
 *
 * The same rules as the map (geo-stats.service.ts), so every number matches it:
 * workers by their trade and home; jobs, applications and hires by the job's trade and work
 * site; dates in India time (workers by sign-up, jobs by publish date, hires by hire day).
 * A company "hiring" has at least one counted job (open now by default) in the trade;
 * a company "that hired" has at least one hire in it.
 */

export type Trade = (typeof TRADES)[number];
const MONTHS = 12;
const IST = 'Asia/Kolkata';
/** Shares (own state, women) need at least this many people, or they say little. */
const MIN_SHARE = 5;
/** The companies list is long enough for "Show all" without being a full export. */
const MAX_COMPANIES = 50;
const TOP_TOWNS = 8;

type TradeCount = { trade: string | null; count: number };

const share = (part: number, whole: number) =>
  whole >= MIN_SHARE ? Math.round((part * 1000) / whole) / 10 : null;

/** Monthly pay from a pay amount and its period (daily pay × working days). */
const monthly = (amount: Prisma.Sql, period: Prisma.Sql) =>
  Prisma.sql`(${amount} * (CASE WHEN ${period} = 'day' THEN ${WORKING_DAYS_PER_MONTH}::int ELSE 1 END))`;

// ── Every trade side by side ──

async function loadTradeOverview(f: Filters) {
  const all = { ...f, trade: undefined };
  const [workers, jobs, companiesHiring, applications, hires, people, companiesHired, noTrade] =
    await Promise.all([
      prisma.$queryRaw<TradeCount[]>`
      SELECT w."trade", count(*)::int AS "count"
      FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
      WHERE ${countedWorkers(all)} GROUP BY w."trade"`,
      prisma.$queryRaw<(TradeCount & { openings: number })[]>`
      SELECT j."trade", count(*)::int AS "count", coalesce(sum(j."openings"), 0)::int AS "openings"
      FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId"
      WHERE ${countedJobs(all)} GROUP BY j."trade"`,
      prisma.$queryRaw<TradeCount[]>`
      SELECT j."trade", count(DISTINCT j."companyId")::int AS "count"
      FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId"
      WHERE ${countedJobs(all)} GROUP BY j."trade"`,
      prisma.$queryRaw<TradeCount[]>`
      SELECT j."trade", count(*)::int AS "count"
      FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId"
      WHERE ${jobFiltersForApplications(all)} ${inRange(Prisma.sql`a."createdAt"`, all)}
      GROUP BY j."trade"`,
      prisma.$queryRaw<TradeCount[]>`
      SELECT j."trade", count(*)::int AS "count"
      FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId"
      WHERE a."stage" = 'hired' AND ${jobFiltersForApplications(all)} ${inRange(HIRED_AT, all)}
      GROUP BY j."trade"`,
      prisma.$queryRaw<TradeCount[]>`
      SELECT j."trade", count(DISTINCT a."workerId")::int AS "count"
      FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId"
      WHERE a."stage" = 'hired' AND ${jobFiltersForApplications(all)} ${inRange(HIRED_AT, all)}
      GROUP BY j."trade"`,
      prisma.$queryRaw<TradeCount[]>`
      SELECT j."trade", count(DISTINCT j."companyId")::int AS "count"
      FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId"
      WHERE a."stage" = 'hired' AND ${jobFiltersForApplications(all)} ${inRange(HIRED_AT, all)}
      GROUP BY j."trade"`,
      // Workers who have not picked a trade yet: in no row, but said, so the totals can be read.
      prisma.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS "count"
      FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
      WHERE ${countedWorkers(all)} AND w."trade" IS NULL`,
    ]);

  const of = (rows: TradeCount[], trade: Trade) => rows.find((r) => r.trade === trade)?.count ?? 0;
  const trades = TRADES.map((trade) => ({
    trade,
    workers: of(workers, trade),
    jobs: of(jobs, trade),
    openings: jobs.find((r) => r.trade === trade)?.openings ?? 0,
    companiesHiring: of(companiesHiring, trade),
    applications: of(applications, trade),
    hires: of(hires, trade),
    peopleHired: of(people, trade),
    companiesHired: of(companiesHired, trade),
  })).sort((a, b) => b.hires - a.hires || b.workers - a.workers || a.trade.localeCompare(b.trade));

  return {
    asOf: new Date().toISOString(),
    filters: publicFilters(all),
    trades,
    /** Workers with no trade on their profile (counted on the map, in no trade here). */
    workersWithoutTrade: noTrade[0]?.count ?? 0,
  };
}

export type TradeOverview = Awaited<ReturnType<typeof loadTradeOverview>>;
const overviewCache = new TtlCache<TradeOverview>(5 * 60 * 1000);
registerStatsCache(overviewCache);

/** GET /admin/stats/trades: every trade with its workers, jobs, companies and hires. */
export function getTradeOverview({ refresh, ...f }: GeoStatsFilters): Promise<TradeOverview> {
  if (refresh) clearStatsCache();
  return overviewCache.get(cacheKey({ ...f, trade: undefined }), () => loadTradeOverview(f));
}

// ── One trade in full ──

type PlaceRow = { place: string | null; count: number; extra: number };

async function loadTradeDetail(f: Filters, trade: Trade) {
  const t: Filters = { ...f, trade };
  const allTime: Filters = { ...t, from: undefined, to: undefined };
  const months = lastMonths(MONTHS);
  const monthsStart = new Date(`${months[0]}-01T00:00:00+05:30`);
  const odisha = DISTRICT_STATE;
  const hired = Prisma.sql`a."stage" = 'hired' AND ${jobFiltersForApplications(t)} ${inRange(HIRED_AT, t)}`;
  // "Reached a step": the stage now, or the timeline for those who were later rejected or withdrew.
  const reached = (stages: string[]) => Prisma.sql`(a."stage"::text = ANY(${stages}::text[]) OR EXISTS (
    SELECT 1 FROM "application_events" e WHERE e."applicationId" = a."id" AND e."type"::text = ANY(${stages}::text[])))`;

  const [
    totals,
    pay,
    funnel,
    hireMonths,
    workerMonths,
    companies,
    homeStates,
    homeDistricts,
    homeTowns,
    workerStates,
    workerDistricts,
    jobStates,
    jobDistricts,
    hireStates,
    hireDistricts,
    gender,
  ] = await Promise.all([
    prisma.$queryRaw<
      {
        workers: number;
        jobs: number;
        openings: number;
        companiesHiring: number;
        applications: number;
        hires: number;
        peopleHired: number;
        companiesHired: number;
        sameState: number;
        bothKnown: number;
      }[]
    >`
      SELECT
        (SELECT count(*) FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId" WHERE ${countedWorkers(t)})::int AS "workers",
        (SELECT count(*) FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId" WHERE ${countedJobs(t)})::int AS "jobs",
        (SELECT coalesce(sum(j."openings"), 0) FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId" WHERE ${countedJobs(t)})::int AS "openings",
        (SELECT count(DISTINCT j."companyId") FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId" WHERE ${countedJobs(t)})::int AS "companiesHiring",
        (SELECT count(*) FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId"
          WHERE ${jobFiltersForApplications(t)} ${inRange(Prisma.sql`a."createdAt"`, t)})::int AS "applications",
        (SELECT count(*) FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId" WHERE ${hired})::int AS "hires",
        (SELECT count(DISTINCT a."workerId") FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId" WHERE ${hired})::int AS "peopleHired",
        (SELECT count(DISTINCT j."companyId") FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId" WHERE ${hired})::int AS "companiesHired",
        (SELECT count(*) FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId" JOIN "worker_profiles" w ON w."userId" = a."workerId"
          WHERE ${hired} AND w."state" = ANY(${[...STATE_NAMES]}::text[]) AND w."state" = j."state")::int AS "sameState",
        (SELECT count(*) FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId" JOIN "worker_profiles" w ON w."userId" = a."workerId"
          WHERE ${hired} AND w."state" = ANY(${[...STATE_NAMES]}::text[]) AND j."state" = ANY(${[...STATE_NAMES]}::text[]))::int AS "bothKnown"`,
    // Pay: what jobs offer (middle of the range) and what hired workers were offered, both monthly.
    prisma.$queryRaw<{ posted: number | null; postedJobs: number; offered: number | null; offers: number }[]>`
      SELECT
        (SELECT round(avg(${monthly(Prisma.sql`(CASE WHEN j."payMin" IS NOT NULL AND j."payMax" IS NOT NULL THEN (j."payMin" + j."payMax") / 2.0 ELSE coalesce(j."payMin", j."payMax") END)`, Prisma.sql`j."payPeriod"`)}))
          FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId" WHERE ${countedJobs(t)})::int AS "posted",
        (SELECT count(*) FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId"
          WHERE ${countedJobs(t)} AND coalesce(j."payMin", j."payMax") IS NOT NULL)::int AS "postedJobs",
        (SELECT round(avg(${monthly(Prisma.sql`o."pay"`, Prisma.sql`o."payPeriod"`)}))
          FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId" JOIN "offers" o ON o."applicationId" = a."id" WHERE ${hired})::int AS "offered",
        (SELECT count(*) FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId" JOIN "offers" o ON o."applicationId" = a."id" WHERE ${hired})::int AS "offers"`,
    prisma.$queryRaw<
      { applied: number; shortlisted: number; interview: number; offer: number; hired: number }[]
    >`
      SELECT count(*)::int AS "applied",
        (count(*) FILTER (WHERE ${reached(['shortlisted', 'interview', 'offer', 'hired'])}))::int AS "shortlisted",
        (count(*) FILTER (WHERE ${reached(['interview', 'offer', 'hired'])}))::int AS "interview",
        (count(*) FILTER (WHERE ${reached(['offer', 'hired'])}))::int AS "offer",
        (count(*) FILTER (WHERE a."stage" = 'hired'))::int AS "hired"
      FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId"
      WHERE ${jobFiltersForApplications(t)} ${inRange(Prisma.sql`a."createdAt"`, t)}`,
    // Last 12 months whatever the date filter, so growth is always visible.
    prisma.$queryRaw<{ month: string; count: number }[]>`
      SELECT to_char(${HIRED_AT} AT TIME ZONE ${IST}, 'YYYY-MM') AS "month", count(*)::int AS "count"
      FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId"
      WHERE a."stage" = 'hired' AND ${jobFiltersForApplications(allTime)} AND ${HIRED_AT} >= ${monthsStart}
      GROUP BY 1`,
    prisma.$queryRaw<{ month: string; count: number }[]>`
      SELECT to_char(u."createdAt" AT TIME ZONE ${IST}, 'YYYY-MM') AS "month", count(*)::int AS "count"
      FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
      WHERE ${countedWorkers(allTime)} AND u."createdAt" >= ${monthsStart}
      GROUP BY 1`,
    // Companies with a hire or a counted job in this trade.
    prisma.$queryRaw<
      {
        id: string;
        name: string;
        city: string | null;
        state: string | null;
        verified: boolean;
        hires: number;
        jobs: number;
        openings: number;
        lastHire: Date | null;
      }[]
    >`
      WITH h AS (
        SELECT j."companyId" AS "id", count(*)::int AS "hires", max(${HIRED_AT}) AS "lastHire"
        FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId" WHERE ${hired} GROUP BY 1),
      o AS (
        SELECT j."companyId" AS "id", count(*)::int AS "jobs", coalesce(sum(j."openings"), 0)::int AS "openings"
        FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId" WHERE ${countedJobs(t)} GROUP BY 1)
      SELECT c."id", c."name", c."city", c."state", (c."verification" = 'approved') AS "verified",
        coalesce(h."hires", 0)::int AS "hires", coalesce(o."jobs", 0)::int AS "jobs",
        coalesce(o."openings", 0)::int AS "openings", h."lastHire"
      FROM "companies" c LEFT JOIN h ON h."id" = c."id" LEFT JOIN o ON o."id" = c."id"
      WHERE h."id" IS NOT NULL OR o."id" IS NOT NULL
      ORDER BY "hires" DESC, "openings" DESC, c."name"
      LIMIT ${MAX_COMPANIES}::int`,
    // Where the hired workers come from: home state, Odisha district, town.
    prisma.$queryRaw<PlaceRow[]>`
      SELECT w."state" AS "place", count(*)::int AS "count", 0 AS "extra"
      FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId" JOIN "worker_profiles" w ON w."userId" = a."workerId"
      WHERE ${hired} GROUP BY 1`,
    prisma.$queryRaw<PlaceRow[]>`
      SELECT w."district" AS "place", count(*)::int AS "count", 0 AS "extra"
      FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId" JOIN "worker_profiles" w ON w."userId" = a."workerId"
      WHERE ${hired} AND w."state" = ${odisha} GROUP BY 1`,
    prisma.$queryRaw<{ name: string; state: string | null; count: number }[]>`
      SELECT mode() WITHIN GROUP (ORDER BY trim(w."city")) AS "name", nullif(w."state", '') AS "state", count(*)::int AS "count"
      FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId" JOIN "worker_profiles" w ON w."userId" = a."workerId"
      WHERE ${hired} AND nullif(trim(w."city"), '') IS NOT NULL
      GROUP BY lower(trim(w."city")), nullif(w."state", '')
      ORDER BY "count" DESC, 1 LIMIT ${TOP_TOWNS}::int`,
    // Map rows: workers by home, jobs (positions) and hires by work site.
    prisma.$queryRaw<PlaceRow[]>`
      SELECT w."state" AS "place", count(*)::int AS "count", 0 AS "extra"
      FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
      WHERE ${countedWorkers(t)} GROUP BY 1`,
    prisma.$queryRaw<PlaceRow[]>`
      SELECT w."district" AS "place", count(*)::int AS "count", 0 AS "extra"
      FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
      WHERE ${countedWorkers(t)} AND w."state" = ${odisha} GROUP BY 1`,
    prisma.$queryRaw<PlaceRow[]>`
      SELECT j."state" AS "place", count(*)::int AS "count", coalesce(sum(j."openings"), 0)::int AS "extra"
      FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId"
      WHERE ${countedJobs(t)} GROUP BY 1`,
    prisma.$queryRaw<PlaceRow[]>`
      SELECT j."district" AS "place", count(*)::int AS "count", coalesce(sum(j."openings"), 0)::int AS "extra"
      FROM "jobs" j JOIN "companies" c ON c."id" = j."companyId"
      WHERE ${countedJobs(t)} AND j."state" = ${odisha} GROUP BY 1`,
    prisma.$queryRaw<PlaceRow[]>`
      SELECT j."state" AS "place", count(*)::int AS "count", 0 AS "extra"
      FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId"
      WHERE ${hired} GROUP BY 1`,
    prisma.$queryRaw<PlaceRow[]>`
      SELECT j."district" AS "place", count(*)::int AS "count", 0 AS "extra"
      FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId"
      WHERE ${hired} AND j."state" = ${odisha} GROUP BY 1`,
    prisma.$queryRaw<
      { workersFemale: number; workersTotal: number; hiresFemale: number; hiresTotal: number }[]
    >`
      SELECT
        (SELECT count(*) FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
          WHERE ${countedWorkers(t)} AND w."gender" = 'female')::int AS "workersFemale",
        (SELECT count(*) FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
          WHERE ${countedWorkers(t)} AND w."gender" IS NOT NULL)::int AS "workersTotal",
        (SELECT count(*) FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId" JOIN "worker_profiles" w ON w."userId" = a."workerId"
          WHERE ${hired} AND w."gender" = 'female')::int AS "hiresFemale",
        (SELECT count(*) FROM "applications" a JOIN "jobs" j ON j."id" = a."jobId" JOIN "worker_profiles" w ON w."userId" = a."workerId"
          WHERE ${hired} AND w."gender" IS NOT NULL)::int AS "hiresTotal"`,
  ]);

  const total = totals[0]!;
  const p = pay[0]!;
  const g = gender[0]!;

  // Rows by place: a listed place, or "unknown" for empty or unlisted text, so sums add up.
  const tally = (rows: PlaceRow[], names: readonly string[]) => {
    const known = new Set<string>(names);
    const map = new Map<string, { count: number; extra: number }>();
    let unknown = 0;
    for (const r of rows) {
      if (r.place && known.has(r.place)) map.set(r.place, { count: r.count, extra: r.extra });
      else unknown += r.count;
    }
    return { map, unknown };
  };
  const states = {
    workers: tally(workerStates, STATE_NAMES),
    jobs: tally(jobStates, STATE_NAMES),
    hires: tally(hireStates, STATE_NAMES),
    home: tally(homeStates, STATE_NAMES),
  };
  const districts = {
    workers: tally(workerDistricts, ODISHA_DISTRICTS),
    jobs: tally(jobDistricts, ODISHA_DISTRICTS),
    hires: tally(hireDistricts, ODISHA_DISTRICTS),
    home: tally(homeDistricts, ODISHA_DISTRICTS),
  };
  const row = (s: typeof states, name: string) => ({
    workers: s.workers.map.get(name)?.count ?? 0,
    jobs: s.jobs.map.get(name)?.count ?? 0,
    openings: s.jobs.map.get(name)?.extra ?? 0,
    /** Hires at work sites in this place. */
    hires: s.hires.map.get(name)?.count ?? 0,
    /** Hired workers whose home is in this place (wherever they went to work). */
    hiredFromHere: s.home.map.get(name)?.count ?? 0,
  });
  const ranked = (m: Map<string, { count: number }>) =>
    [...m]
      .map(([name, v]) => ({ name, count: v.count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    trade,
    asOf: new Date().toISOString(),
    filters: publicFilters(t),
    totals: {
      workers: total.workers,
      jobs: total.jobs,
      openings: total.openings,
      companiesHiring: total.companiesHiring,
      applications: total.applications,
      hires: total.hires,
      peopleHired: total.peopleHired,
      companiesHired: total.companiesHired,
    },
    /** Average monthly pay; null when no job shows pay or nobody hired had an offer saved. */
    pay: {
      postedMonthly: p.postedJobs ? p.posted : null,
      postedJobs: p.postedJobs,
      offeredMonthly: p.offers ? p.offered : null,
      offers: p.offers,
    },
    /** Everyone who reached each step (later rejected or withdrawn included). */
    funnel: funnel[0]!,
    byMonth: months.map((month) => ({
      month,
      hires: hireMonths.find((r) => r.month === month)?.count ?? 0,
      workers: workerMonths.find((r) => r.month === month)?.count ?? 0,
    })),
    companies: companies.map((c) => ({ ...c, lastHire: c.lastHire ? c.lastHire.toISOString() : null })),
    hiredFrom: {
      states: ranked(states.home.map),
      /** Hired workers with no known home state. */
      unknownState: states.home.unknown,
      /** Odisha only: hired workers from Odisha by home district. */
      odishaDistricts: ranked(districts.home.map),
      odishaUnknownDistrict: districts.home.unknown,
      towns: homeTowns,
      /** Percent hired in their own state, of hires with both states known; null below 5. */
      sameStateShare: share(total.sameState, total.bothKnown),
      bothKnown: total.bothKnown,
    },
    /** Percent women, of people who gave a gender; null below 5. */
    women: {
      workers: share(g.workersFemale, g.workersTotal),
      hires: share(g.hiresFemale, g.hiresTotal),
    },
    map: {
      states: STATE_NAMES.map((state) => ({ state, ...row(states, state) })),
      unknown: {
        workers: states.workers.unknown,
        jobs: states.jobs.unknown,
        hires: states.hires.unknown,
        hiredFromHere: states.home.unknown,
      },
      odisha: ODISHA_DISTRICTS.map((district) => ({ district, ...row(districts, district) })),
      odishaUnknown: {
        workers: districts.workers.unknown,
        jobs: districts.jobs.unknown,
        hires: districts.hires.unknown,
        hiredFromHere: districts.home.unknown,
      },
    },
  };
}

export type TradeDetail = Awaited<ReturnType<typeof loadTradeDetail>>;
const detailCache = new TtlCache<TradeDetail>(5 * 60 * 1000);
registerStatsCache(detailCache);

/** GET /admin/stats/trades/:trade: one trade in full. */
export function getTradeDetail({ refresh, ...f }: GeoStatsFilters, trade: Trade): Promise<TradeDetail> {
  if (refresh) clearStatsCache();
  return detailCache.get(`${trade}|${cacheKey({ ...f, trade })}`, () => loadTradeDetail(f, trade));
}

export const isTrade = (value: string): value is Trade => (TRADES as readonly string[]).includes(value);
