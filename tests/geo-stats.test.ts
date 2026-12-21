import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { STATE_NAMES } from '../src/lib/states.js';
import { indiaDayKey } from '../src/lib/dates.js';
import { clearStatsCache, lastMonths } from '../src/modules/admin/geo-stats.service.js';
import { adminUser, app, authHeader, createEmployer, createJobInDb, createWorker } from './helpers.js';

/**
 * The India map numbers (plan step M2). Sikkim and Ladakh are used only by this file,
 * so their numbers are exact; other places are checked as before/after differences.
 */
const API = '/api/v1/admin/stats/geo';
let admin: { Authorization: string };

const geo = async (query = '') => {
  const res = await request(app).get(`${API}?${query}`).set(admin);
  expect(res.status).toBe(200);
  return res.body;
};
type MapRow = { state: string } & Record<string, number | null>;
const row = (body: { states: MapRow[] }, state: string) => body.states.find((s) => s.state === state)!;
const today = indiaDayKey(new Date());
const tomorrow = indiaDayKey(new Date(Date.now() + 86_400_000));
const yesterday = '2000-01-01';

async function worker(profile: Record<string, unknown>, user: Record<string, unknown> = {}) {
  const created = await createWorker();
  await prisma.workerProfile.update({ where: { userId: created.id }, data: profile });
  if (Object.keys(user).length) await prisma.user.update({ where: { id: created.id }, data: user });
  return created;
}

let unknownBefore: { workers: number };

beforeAll(async () => {
  admin = await authHeader(await adminUser());
  clearStatsCache();
  unknownBefore = (await geo()).unknown;

  // ── Sikkim: workers ──
  const asha = await worker({ state: 'Sikkim', city: 'Gangtok', trade: 'welder', gender: 'female' });
  await worker({ state: 'Sikkim', city: 'gangtok ', trade: 'helper', gender: 'male' });
  await worker({ state: 'Sikkim', city: 'Gangtok' }, { status: 'blocked' }); // not counted
  await worker({ state: 'Sikkim', city: 'Gangtok' }, { deletedAt: new Date() }); // not counted
  await worker({ state: 'not a state', city: 'Somewhere' }); // counted under "unknown"

  // ── Sikkim: companies ──
  const approved = (await createEmployer({ verification: 'approved' })).company;
  await prisma.company.update({
    where: { id: approved.id },
    data: { state: 'Sikkim', name: 'Sikkim Steel' },
  });
  const pending = (await createEmployer()).company;
  await prisma.company.update({ where: { id: pending.id }, data: { state: 'Sikkim' } });
  const blocked = (await createEmployer({ verification: 'approved' })).company;
  await prisma.company.update({ where: { id: blocked.id }, data: { state: 'Sikkim', status: 'blocked' } });

  // ── Sikkim: jobs ──
  const sikkimJob = (data: Record<string, unknown>) =>
    createJobInDb(approved.id, { state: 'Sikkim', city: 'Gangtok', ...data });
  const welderJob = await sikkimJob({
    trade: 'welder',
    openings: 3,
    payMin: 20000,
    payMax: 24000,
    payPeriod: 'month',
    benefits: ['pf_esi', 'food'],
  });
  await sikkimJob({
    trade: 'helper',
    openings: 2,
    payMin: 800,
    payMax: null,
    payPeriod: 'day',
    sector: 'mining',
  });
  await sikkimJob({ trade: 'driver', status: 'draft', postedAt: null }); // never published
  await sikkimJob({ trade: 'driver', status: 'closed' }); // only with jobs=all
  await sikkimJob({ trade: 'driver', deadline: new Date('2020-01-01') }); // last date passed: only with jobs=all
  await sikkimJob({ trade: 'driver', removedByAdmin: true }); // never
  await createJobInDb(pending.id, { state: 'Sikkim', city: 'Gangtok', trade: 'driver' }); // company not approved
  await createJobInDb(blocked.id, { state: 'Sikkim', city: 'Gangtok', trade: 'driver' }); // company blocked

  // ── Sikkim: applications and a hire ──
  const other = await worker({ state: 'Odisha', gender: 'female' });
  await prisma.application.create({ data: { jobId: welderJob.id, workerId: other.id } });
  const hired = await prisma.application.create({
    data: { jobId: welderJob.id, workerId: asha.id, stage: 'hired' },
  });
  await prisma.applicationEvent.create({ data: { applicationId: hired.id, type: 'hired' } });

  // ── Ladakh: enough workers for "jobs per 100 workers" ──
  for (let i = 0; i < 10; i++) await worker({ state: 'Ladakh', city: 'Leh' });
  const ladakhCompany = (await createEmployer({ verification: 'approved' })).company;
  for (let i = 0; i < 3; i++) await createJobInDb(ladakhCompany.id, { state: 'Ladakh', city: 'Leh' });

  clearStatsCache();
});

beforeEach(() => clearStatsCache());

afterAll(async () => {
  await prisma.$disconnect();
});

describe('who can see it', () => {
  it('needs an admin', async () => {
    expect((await request(app).get(API)).status).toBe(401);
    const hr = await authHeader((await createEmployer({ verification: 'approved' })).user);
    const someone = await authHeader(await createWorker());
    for (const auth of [hr, someone]) {
      expect((await request(app).get(API).set(auth)).status).toBe(403);
      expect((await request(app).get(`${API}/Odisha`).set(auth)).status).toBe(403);
    }
  });
});

describe('GET /admin/stats/geo', () => {
  it('lists all 36 states in the fixed order, including those with nothing', async () => {
    const body = await geo();
    expect(body.states.map((s: { state: string }) => s.state)).toEqual(STATE_NAMES);
    expect(row(body, 'Lakshadweep')).toEqual({
      state: 'Lakshadweep',
      workers: 0,
      companies: 0,
      verifiedCompanies: 0,
      jobs: 0,
      openings: 0,
      applications: 0,
      hires: 0,
      jobsPer100Workers: null,
    });
    expect(body.filters).toEqual({ from: null, to: null, trade: null, sector: null, jobs: 'open' });
    expect(body.ratioMinWorkers).toBe(10);
    expect(new Date(body.asOf).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('counts only what should count (plan M0.3)', async () => {
    expect(row(await geo(), 'Sikkim')).toEqual({
      state: 'Sikkim',
      workers: 2, // not the blocked or deleted one
      companies: 2, // approved + pending, not the blocked one
      verifiedCompanies: 1,
      jobs: 2, // open, published, company approved and not blocked
      openings: 5,
      applications: 2,
      hires: 1,
      jobsPer100Workers: null, // fewer than 10 workers
    });
  });

  it('jobs=all adds closed jobs and jobs whose last date passed, never drafts or removed ones', async () => {
    expect(row(await geo('jobs=all'), 'Sikkim')).toMatchObject({ jobs: 4, openings: 7 });
  });

  it('places a job at its work site, not at the company address', async () => {
    // The Sikkim jobs belong to a company whose address is in Sikkim, the Ladakh ones to an Odisha company.
    expect(row(await geo(), 'Ladakh')).toMatchObject({ jobs: 3, companies: 0 });
  });

  it('gives jobs per 100 workers once there are at least 10 workers', async () => {
    expect(row(await geo(), 'Ladakh')).toMatchObject({ workers: 10, jobs: 3, jobsPer100Workers: 30 });
  });

  it('counts a state not in the list as unknown, and the totals add up', async () => {
    const body = await geo();
    // Counted straight from the database: workers with no state or one that is not in the list.
    const unknownWorkers = await prisma.workerProfile.count({
      where: {
        user: { role: 'worker', deletedAt: null, status: { not: 'blocked' } },
        OR: [{ state: null }, { state: { notIn: [...STATE_NAMES] } }],
      },
    });
    expect(body.unknown.workers).toBe(unknownWorkers);
    expect(body.unknown.workers).toBeGreaterThan(unknownBefore.workers);
    for (const key of [
      'workers',
      'companies',
      'verifiedCompanies',
      'jobs',
      'openings',
      'applications',
      'hires',
    ]) {
      const sum = body.states.reduce((total: number, s: Record<string, number>) => total + s[key]!, 0);
      expect(body.totals[key], key).toBe(sum + body.unknown[key]);
    }
    expect(body.totals.peopleHired).toBeLessThanOrEqual(body.totals.hires);
    expect(body.totals.peopleHired).toBeGreaterThanOrEqual(1);
  });

  it('filters by trade and industry', async () => {
    expect(row(await geo('trade=welder'), 'Sikkim')).toMatchObject({
      workers: 1,
      jobs: 1,
      openings: 3,
      applications: 2,
      hires: 1,
      companies: 2, // companies have no trade, so they are not filtered by it
    });
    expect(row(await geo('sector=mining'), 'Sikkim')).toMatchObject({
      jobs: 1,
      openings: 2,
      applications: 0,
    });
  });

  it('filters by days in India time, both days included', async () => {
    expect(row(await geo(`from=${today}&to=${today}`), 'Sikkim')).toMatchObject({
      workers: 2,
      jobs: 2,
      hires: 1,
    });
    expect(row(await geo(`from=${tomorrow}`), 'Sikkim')).toMatchObject({ workers: 0, jobs: 0, hires: 0 });
    expect(row(await geo(`to=${yesterday}`), 'Sikkim')).toMatchObject({
      workers: 0,
      companies: 0,
      applications: 0,
    });
  });

  it('treats blank filters as not set', async () => {
    const body = await geo('from=&to=&trade=&sector=&jobs=');
    expect(body.filters).toEqual({ from: null, to: null, trade: null, sector: null, jobs: 'open' });
  });

  it.each([
    ['from=2026-12-10&to=2026-12-01', 'from: The start date must be on or before the end date.'],
    ['from=2026-13-40', 'from: Use a date like 2026-12-01.'],
    ['to=yesterday', 'to: Use a date like 2026-12-01.'],
    ['trade=plumber', 'trade: Choose a trade from the list.'],
    ['sector=banking', 'sector: Choose an industry from the list.'],
    ['jobs=some', 'jobs: Choose open or all.'],
  ])('refuses %s', async (query, message) => {
    const res = await request(app).get(`${API}?${query}`).set(admin);
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(message);
  });

  it('keeps the answer for a while, and refresh=true gets new numbers', async () => {
    const first = await geo();
    await worker({ state: 'Sikkim' });
    const cached = await geo();
    expect(cached.asOf).toBe(first.asOf);
    expect(row(cached, 'Sikkim').workers).toBe(2);

    const fresh = await geo('refresh=true');
    expect(row(fresh, 'Sikkim').workers).toBe(3);
    await prisma.workerProfile.updateMany({ where: { state: 'Sikkim', city: null }, data: { state: null } });
  });

  it('different filters are kept apart in the cache', async () => {
    expect(row(await geo(), 'Sikkim').jobs).toBe(2);
    expect(row(await geo('jobs=all'), 'Sikkim').jobs).toBe(4);
    expect(row(await geo(), 'Sikkim').jobs).toBe(2);
  });
});

describe('GET /admin/stats/geo/:state', () => {
  const panel = async (state: string, query = '') => {
    const res = await request(app)
      .get(`${API}/${encodeURIComponent(state)}?${query}`)
      .set(admin);
    expect(res.status).toBe(200);
    return res.body;
  };

  it('has the same counts as the map', async () => {
    const [map, body] = [await geo(), await panel('Sikkim')];
    const { state, jobsPer100Workers, ...counts } = row(map, 'Sikkim') as Record<string, unknown>;
    expect(body).toMatchObject({ state, jobsPer100Workers, counts, ratioMinWorkers: 10 });
  });

  it('shows trades wanted and available, cities and companies', async () => {
    const body = await panel('Sikkim');
    expect(body.tradesWanted).toEqual([
      { name: 'welder', count: 3 },
      { name: 'helper', count: 2 },
    ]);
    expect(body.tradesAvailable).toEqual([
      { name: 'helper', count: 1 },
      { name: 'welder', count: 1 },
    ]);
    // "Gangtok" and "gangtok " are one city, shown in the common spelling.
    expect(body.topCities.workers).toEqual([{ name: 'Gangtok', count: 2 }]);
    expect(body.topCities.jobs).toEqual([{ name: 'Gangtok', count: 2 }]);
    expect(body.topCompanies).toEqual([
      { id: expect.any(String), name: 'Sikkim Steel', jobs: 2, openings: 5 },
    ]);
  });

  it('works out monthly pay (daily pay × 26), PF/ESI and women share', async () => {
    const body = await panel('Sikkim');
    // (20000 + 24000) / 2 = 22000 and 800 × 26 = 20800, so the average is 21400.
    expect(body.pay).toEqual({ averageMonthly: 21400, jobsWithPay: 2, jobs: 2 });
    expect(body.pfEsi).toEqual({ jobs: 1, of: 2 });
    expect(body.gender).toEqual({
      workers: { female: 1, male: 1, other: 0, notGiven: 0 },
      hires: { female: 1, male: 0, other: 0, notGiven: 0 },
    });
  });

  it('leaves jobs without pay out of the average', async () => {
    const body = await panel('Ladakh');
    // createJobInDb gives payMin 15000 and no max.
    expect(body.pay).toEqual({ averageMonthly: 15000, jobsWithPay: 3, jobs: 3 });
  });

  it('lastMonths counts back in India time, across the new year', () => {
    // 31 Dec 2026, 20:00 UTC is already 1 Jan 2027 in India.
    expect(lastMonths(3, new Date('2026-12-31T20:00:00Z'))).toEqual(['2026-11', '2026-12', '2027-01']);
    expect(lastMonths(2, new Date('2026-03-15T00:00:00Z'))).toEqual(['2026-02', '2026-03']);
  });

  it('shows sign-ups for the last 12 months, this month last', async () => {
    const body = await panel('Sikkim');
    expect(body.signupsByMonth).toHaveLength(12);
    expect(body.signupsByMonth.at(-1)).toEqual({ month: today.slice(0, 7), workers: 2, companies: 2 });
  });

  it('a state with nothing shows zeros and empty lists, not errors', async () => {
    const body = await panel('Lakshadweep');
    expect(body.counts.workers).toBe(0);
    expect(body.tradesWanted).toEqual([]);
    expect(body.topCompanies).toEqual([]);
    expect(body.pay).toEqual({ averageMonthly: null, jobsWithPay: 0, jobs: 0 });
    expect(body.pfEsi).toEqual({ jobs: 0, of: 0 });
  });

  it('accepts the name in any case or by an old name', async () => {
    expect((await panel('sikkim')).state).toBe('Sikkim');
    expect((await panel('Orissa')).state).toBe('Odisha');
  });

  it('applies the same filters', async () => {
    const body = await panel('Sikkim', 'trade=welder');
    expect(body.counts.jobs).toBe(1);
    expect(body.tradesWanted).toEqual([{ name: 'welder', count: 3 }]);
    expect(body.filters.trade).toBe('welder');
  });

  it('gives 404 for a place that is not a state, and 422 for bad filters', async () => {
    expect((await request(app).get(`${API}/Atlantis`).set(admin)).status).toBe(404);
    expect((await request(app).get(`${API}/OD`).set(admin)).status).toBe(404);
    expect((await request(app).get(`${API}/Sikkim?trade=plumber`).set(admin)).status).toBe(422);
  });
});
