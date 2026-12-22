import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { TRADES } from '../src/lib/catalog.js';
import { clearStatsCache } from '../src/modules/admin/geo-stats.service.js';
import { adminUser, app, authHeader, createEmployer, createJobInDb, createWorker } from './helpers.js';

/**
 * Numbers by trade (admin "Trades" page). Other test files share the database, so the checks
 * compare numbers before and after this file adds its own data (files run one at a time),
 * and check sums that must always add up.
 */
const API = '/api/v1/admin/stats';
let admin: { Authorization: string };

type Overview = { trades: Record<string, number | string>[] };
type Detail = {
  totals: Record<string, number>;
  funnel: Record<string, number>;
  byMonth: { month: string; hires: number; workers: number }[];
  companies: { id: string; hires: number; jobs: number; openings: number; verified: boolean }[];
  hiredFrom: {
    states: { name: string; count: number }[];
    unknownState: number;
    odishaDistricts: { name: string; count: number }[];
    odishaUnknownDistrict: number;
    bothKnown: number;
  };
  pay: { postedMonthly: number | null; postedJobs: number };
  map: {
    states: { state: string; workers: number; jobs: number; hires: number; hiredFromHere: number }[];
    unknown: Record<string, number>;
    odisha: { district: string; workers: number; hires: number; hiredFromHere: number }[];
    odishaUnknown: Record<string, number>;
  };
};

const get = async <T>(path: string): Promise<T> => {
  const res = await request(app).get(`${API}${path}`).set(admin);
  expect(res.status).toBe(200);
  return res.body as T;
};
const row = (o: Overview, trade: string) => o.trades.find((t) => t.trade === trade)!;
const place = <T extends { state: string }>(rows: T[], state: string) => rows.find((r) => r.state === state)!;
const named = (rows: { name: string; count: number }[], name: string) =>
  rows.find((r) => r.name === name)?.count ?? 0;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

async function worker(profile: Record<string, unknown>) {
  const created = await createWorker();
  await prisma.workerProfile.update({ where: { userId: created.id }, data: profile });
  return created;
}

async function apply(jobId: string, workerId: string, stage: 'hired' | 'rejected', passed: string[] = []) {
  const application = await prisma.application.create({ data: { jobId, workerId, stage } });
  for (const type of [...passed, ...(stage === 'hired' ? ['hired'] : [])])
    await prisma.applicationEvent.create({ data: { applicationId: application.id, type: type as 'hired' } });
}

let before: { overview: Overview; electrician: Detail };
let after: { overview: Overview; electrician: Detail };
let companyId: string;

beforeAll(async () => {
  admin = await authHeader(await adminUser());
  clearStatsCache();
  before = { overview: await get('/trades'), electrician: await get('/trades/electrician') };

  // Company A: two open electrician jobs (Sikkim, Odisha/Khordha) and one welder job.
  // Company B: one closed electrician job only (counts with jobs=all).
  const a = (await createEmployer({ verification: 'approved' })).company;
  const b = (await createEmployer({ verification: 'approved' })).company;
  companyId = a.id;
  const sikkimJob = await createJobInDb(a.id, {
    trade: 'electrician',
    state: 'Sikkim',
    city: 'Gangtok',
    openings: 4,
  });
  const odishaJob = await createJobInDb(a.id, {
    trade: 'electrician',
    state: 'Odisha',
    city: 'Bhubaneswar',
    district: 'Khordha',
    openings: 3,
    payMin: 600,
    payMax: 600,
    payPeriod: 'day',
  });
  await createJobInDb(a.id, { trade: 'welder', state: 'Sikkim', city: 'Gangtok' });
  await createJobInDb(b.id, { trade: 'electrician', state: 'Sikkim', city: 'Gangtok', status: 'closed' });

  // Two electricians hired in Sikkim: one from Angul (Odisha), one local. A welder is turned down
  // after an interview on the Odisha electrician job.
  const fromAngul = await worker({ trade: 'electrician', state: 'Odisha', city: 'Angul', district: 'Angul' });
  const local = await worker({ trade: 'electrician', state: 'Sikkim', city: 'Gangtok' });
  const welder = await worker({ trade: 'welder', state: 'Sikkim', city: 'Gangtok' });
  await apply(sikkimJob.id, fromAngul.id, 'hired', ['shortlisted', 'interview', 'offer']);
  await apply(sikkimJob.id, local.id, 'hired');
  await apply(odishaJob.id, welder.id, 'rejected', ['shortlisted', 'interview']);

  clearStatsCache();
  after = { overview: await get('/trades'), electrician: await get('/trades/electrician') };
});

beforeEach(() => clearStatsCache());

afterAll(async () => {
  await prisma.$disconnect();
});

describe('who can see numbers by trade', () => {
  it.each(['/trades', '/trades/electrician'])('%s needs an admin', async (path) => {
    expect((await request(app).get(`${API}${path}`)).status).toBe(401);
    const workerAuth = await authHeader(await createWorker());
    expect((await request(app).get(`${API}${path}`).set(workerAuth)).status).toBe(403);
  });

  it('refuses a trade that is not in the list', async () => {
    const res = await request(app).get(`${API}/trades/plumber`).set(admin);
    expect(res.status).toBe(404);
  });

  it('refuses bad filters', async () => {
    const res = await request(app).get(`${API}/trades?from=yesterday`).set(admin);
    expect(res.status).toBe(422);
  });
});

describe('every trade side by side', () => {
  it('has one row per trade, whatever the trade filter says', async () => {
    const body = await get<Overview & { filters: { trade: string | null } }>('/trades?trade=welder');
    expect(body.trades.map((t) => t.trade).sort()).toEqual([...TRADES].sort());
    expect(body.filters.trade ?? null).toBeNull();
  });

  it('counts the new workers, jobs, companies and hires under the right trade', () => {
    const was = row(before.overview, 'electrician');
    const now = row(after.overview, 'electrician');
    const diff = (key: string) => Number(now[key]) - Number(was[key]);
    expect(diff('workers')).toBe(2);
    expect(diff('jobs')).toBe(2); // the closed job is left out
    expect(diff('openings')).toBe(7);
    expect(diff('companiesHiring')).toBe(1);
    expect(diff('applications')).toBe(3); // by the job's trade, so the welder's application counts here
    expect(diff('hires')).toBe(2);
    expect(diff('peopleHired')).toBe(2);
    expect(diff('companiesHired')).toBe(1);

    const welder = (key: string) =>
      Number(row(after.overview, 'welder')[key]) - Number(row(before.overview, 'welder')[key]);
    expect(welder('workers')).toBe(1);
    expect(welder('jobs')).toBe(1);
    expect(welder('applications')).toBe(0);
    expect(welder('hires')).toBe(0);
  });

  it('counts closed jobs and their companies with jobs=all', async () => {
    const all = await get<Overview>('/trades?jobs=all');
    const open = await get<Overview>('/trades');
    expect(Number(row(all, 'electrician').jobs)).toBeGreaterThanOrEqual(
      Number(row(open, 'electrician').jobs) + 1,
    );
  });

  it('is sorted by hires', async () => {
    const hires = (await get<Overview>('/trades')).trades.map((t) => Number(t.hires));
    expect(hires).toEqual([...hires].sort((a, b) => b - a));
  });
});

describe('one trade in full', () => {
  const diff = (pick: (d: Detail) => number) => pick(after.electrician) - pick(before.electrician);

  it('matches its row in the overview', () => {
    const r = row(after.overview, 'electrician');
    for (const key of [
      'workers',
      'jobs',
      'openings',
      'companiesHiring',
      'hires',
      'peopleHired',
      'companiesHired',
    ])
      expect(after.electrician.totals[key]).toBe(r[key]);
  });

  it('counts everyone who reached each hiring step, the turned-down included', () => {
    expect(diff((d) => d.funnel.applied!)).toBe(3);
    // A hire passed every step, even with no timeline entry for it; the welder stopped after the interview.
    expect(diff((d) => d.funnel.shortlisted!)).toBe(3);
    expect(diff((d) => d.funnel.interview!)).toBe(3);
    expect(diff((d) => d.funnel.offer!)).toBe(2);
    expect(diff((d) => d.funnel.hired!)).toBe(2);
    const f = after.electrician.funnel;
    expect(f.applied).toBeGreaterThanOrEqual(f.shortlisted!);
    expect(f.offer).toBeGreaterThanOrEqual(f.hired!);
  });

  it("shows the last 12 months, with this month's new hires", () => {
    expect(after.electrician.byMonth).toHaveLength(12);
    expect(diff((d) => d.byMonth.at(-1)!.hires)).toBe(2);
    expect(diff((d) => d.byMonth.at(-1)!.workers)).toBe(2);
  });

  it('lists the company with its hires and open positions', () => {
    const company = after.electrician.companies.find((c) => c.id === companyId);
    expect(company).toMatchObject({ hires: 2, jobs: 2, openings: 7, verified: true });
  });

  it('says where the hired workers come from, and the sums add up', () => {
    expect(diff((d) => named(d.hiredFrom.states, 'Odisha'))).toBe(1);
    expect(diff((d) => named(d.hiredFrom.states, 'Sikkim'))).toBe(1);
    expect(diff((d) => named(d.hiredFrom.odishaDistricts, 'Angul'))).toBe(1);
    expect(diff((d) => d.hiredFrom.bothKnown)).toBe(2);
    const h = after.electrician.hiredFrom;
    expect(sum(h.states.map((s) => s.count)) + h.unknownState).toBe(after.electrician.totals.hires);
  });

  it('puts workers at home, jobs and hires at the work site, and the map adds up', () => {
    const map = (d: Detail, state: string) => place(d.map.states, state);
    expect(diff((d) => map(d, 'Sikkim').workers)).toBe(1);
    expect(diff((d) => map(d, 'Sikkim').jobs)).toBe(1);
    expect(diff((d) => map(d, 'Sikkim').hires)).toBe(2);
    expect(diff((d) => map(d, 'Odisha').hiredFromHere)).toBe(1);
    expect(diff((d) => map(d, 'Odisha').hires)).toBe(0);
    const district = (d: Detail, name: string) => d.map.odisha.find((r) => r.district === name)!;
    expect(diff((d) => district(d, 'Angul').workers)).toBe(1);
    expect(diff((d) => district(d, 'Angul').hiredFromHere)).toBe(1);

    const m = after.electrician.map;
    const t = after.electrician.totals;
    expect(sum(m.states.map((s) => s.workers)) + m.unknown.workers!).toBe(t.workers);
    expect(sum(m.states.map((s) => s.jobs)) + m.unknown.jobs!).toBe(t.jobs);
    expect(sum(m.states.map((s) => s.hires)) + m.unknown.hires!).toBe(t.hires);
    const odisha = place(m.states, 'Odisha');
    expect(sum(m.odisha.map((r) => r.workers)) + m.odishaUnknown.workers!).toBe(odisha.workers);
  });

  it('gives pay as a monthly amount', () => {
    expect(diff((d) => d.pay.postedJobs)).toBe(2);
    expect(after.electrician.pay.postedMonthly).toBeGreaterThan(0);
  });
});
