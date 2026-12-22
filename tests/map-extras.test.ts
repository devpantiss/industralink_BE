import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { districtOfCity, findDistrict, ODISHA_DISTRICTS, resolveDistrict } from '../src/lib/districts.js';
import { clearStatsCache } from '../src/modules/admin/geo-stats.service.js';
import { MIN_SAMPLE, share } from '../src/modules/admin/impact-stats.service.js';
import { publicCount, roundDown } from '../src/modules/admin/public-reach.js';
import { applyDistrictFill, planDistrictFill } from '../src/modules/maintenance/district-fill.js';
import {
  adminUser,
  app,
  authHeader,
  createEmployer,
  createJobInDb,
  createWorker,
  jobInput,
  uniqueWord,
} from './helpers.js';

/**
 * The map extras (plan M4–M9): admin list filters, impact numbers, Odisha districts, towns,
 * movement lines and the public counter. Nagaland and Puducherry are used only by this file,
 * so their numbers are exact; elsewhere the checks are sums that must always add up.
 */
const API = '/api/v1/admin';
let admin: { Authorization: string };

async function worker(profile: Record<string, unknown>, name?: string) {
  const created = await createWorker(name);
  await prisma.workerProfile.update({ where: { userId: created.id }, data: profile });
  return created;
}

async function hire(jobId: string, workerId: string) {
  const app = await prisma.application.create({ data: { jobId, workerId, stage: 'hired' } });
  await prisma.applicationEvent.create({ data: { applicationId: app.id, type: 'hired' } });
}

const get = async (path: string) => {
  const res = await request(app).get(`${API}${path}`).set(admin);
  expect(res.status).toBe(200);
  return res.body;
};

let word: string;

beforeAll(async () => {
  admin = await authHeader(await adminUser());
  word = uniqueWord();

  // Nagaland: 3 workers (one moves to Puducherry for work), Puducherry: 1 open job + 1 closed.
  const company = (await createEmployer({ verification: 'approved' })).company;
  const puducherryJob = await createJobInDb(company.id, {
    state: 'Puducherry',
    city: 'Puducherry',
    title: `${word} open`,
  });
  await createJobInDb(company.id, {
    state: 'Puducherry',
    city: 'Puducherry',
    title: `${word} closed`,
    status: 'closed',
  });
  const nagaJob = await createJobInDb(company.id, { state: 'Nagaland', city: 'Kohima' });
  const movers = [];
  for (let i = 0; i < 3; i++)
    movers.push(await worker({ state: 'Nagaland', city: 'Kohima' }, `${word} naga ${i}`));
  await hire(puducherryJob.id, movers[0]!.id); // Nagaland → Puducherry
  await hire(nagaJob.id, movers[1]!.id); // local in Nagaland
  clearStatsCache();
});

beforeEach(() => clearStatsCache());

afterAll(async () => {
  await prisma.$disconnect();
});

describe('who can see the new numbers', () => {
  it.each(['impact', 'districts', 'towns', 'flows'])('/admin/stats/%s needs an admin', async (path) => {
    expect((await request(app).get(`${API}/stats/${path}`)).status).toBe(401);
    const workerAuth = await authHeader(await createWorker());
    expect((await request(app).get(`${API}/stats/${path}`).set(workerAuth)).status).toBe(403);
  });
});

describe('admin lists by state (plan M4)', () => {
  it('workers in a state, by any spelling of the name', async () => {
    const body = await get(`/users?role=worker&state=nagaland&q=${word}`);
    expect(body).toHaveLength(3);
  });

  it('jobs in a state, and "open" leaves closed jobs out', async () => {
    const all = await get(`/jobs?state=Puducherry&q=${word}`);
    expect(all.map((j: { title: string }) => j.title).sort()).toEqual([`${word} closed`, `${word} open`]);
    const open = await get(`/jobs?state=Puducherry&status=open&q=${word}`);
    expect(open.map((j: { title: string }) => j.title)).toEqual([`${word} open`]);
  });

  it('refuses a place that is not a state', async () => {
    const res = await request(app).get(`${API}/users?role=worker&state=Nowhere`).set(admin);
    expect(res.status).toBe(422);
  });
});

describe('impact numbers (plan M5)', () => {
  it('shares need at least 5 people', () => {
    expect(MIN_SAMPLE).toBe(5);
    expect(share(2, 4)).toBeNull();
    expect(share(1, 5)).toBe(20);
    expect(share(0, 0)).toBeNull();
  });

  it('has every group, and the close-to-home counts add up', async () => {
    const body = await get('/stats/impact');
    expect(body).toMatchObject({
      minSample: 5,
      decentWork: expect.any(Object),
      gender: expect.any(Object),
      fairAccess: expect.any(Object),
    });
    const near = body.fairAccess.closeToHome;
    expect(near.sameTown).toBeLessThanOrEqual(near.sameState); // the same town is also the same state
    expect(near.sameState + near.otherState).toBeLessThanOrEqual(near.of);
    expect(body.decentWork.peopleHired).toBeLessThanOrEqual(body.decentWork.hires);
  });

  it('refuses bad filters', async () => {
    const res = await request(app).get(`${API}/stats/impact?from=2026-12-10&to=2026-12-01`).set(admin);
    expect(res.status).toBe(422);
  });
});

describe('Odisha districts (plan M7)', () => {
  it('finds districts by old spellings and towns', () => {
    expect(ODISHA_DISTRICTS).toHaveLength(30);
    expect(findDistrict('baleshwar')).toBe('Balasore');
    expect(districtOfCity('Rourkela')).toBe('Sundargarh');
    expect(districtOfCity('Gotham')).toBeUndefined();
  });

  it('decides the district to save', () => {
    const saved = { city: 'Rourkela', district: 'Sundargarh', state: 'Odisha' };
    expect(resolveDistrict({ state: 'Jharkhand', district: 'Khordha', city: 'Ranchi' })).toBeNull();
    expect(resolveDistrict({ state: 'Odisha', district: 'Khordha', city: 'Rourkela' })).toBe('Khordha');
    expect(
      resolveDistrict({
        state: 'Odisha',
        district: undefined,
        city: 'rourkela ',
        saved: { ...saved, district: 'Khordha' },
      }),
    ).toBe('Khordha');
    expect(resolveDistrict({ state: 'Odisha', district: undefined, city: 'Cuttack', saved })).toBe('Cuttack');
    expect(resolveDistrict({ state: 'Odisha', district: null, city: 'Gotham', saved })).toBeNull();
  });

  it('a job keeps its district, refuses an unknown one, and drops it outside Odisha', async () => {
    const auth = await authHeader((await createEmployer({ verification: 'approved' })).user);
    const created = await request(app)
      .post('/api/v1/employer/jobs')
      .set(auth)
      .send(jobInput({ location: { city: 'Talcher', state: 'Odisha', district: 'Angul' } }));
    expect(created.status).toBe(201);
    expect(created.body.location).toEqual({ city: 'Talcher', state: 'Odisha', district: 'Angul' });

    const bad = await request(app)
      .patch(`/api/v1/employer/jobs/${created.body.id}`)
      .set(auth)
      .send({ location: { city: 'Talcher', state: 'Odisha', district: 'Gotham' } });
    expect(bad.status).toBe(422);
    expect(bad.body.message).toContain('We could not find the district "Gotham"');

    const moved = await request(app)
      .patch(`/api/v1/employer/jobs/${created.body.id}`)
      .set(auth)
      .send({ location: { city: 'Ranchi', state: 'Jharkhand' } });
    expect(moved.status).toBe(200);
    expect(moved.body.location).toEqual({ city: 'Ranchi', state: 'Jharkhand' });
  });

  it('the district totals match the Odisha row of the map', async () => {
    const [geo, districts] = await Promise.all([get('/stats/geo'), get('/stats/districts')]);
    const odisha = geo.states.find((s: { state: string }) => s.state === 'Odisha');
    for (const key of ['workers', 'jobs', 'openings', 'applications', 'hires'] as const) {
      const sum =
        districts.districts.reduce((n: number, d: Record<string, number>) => n + d[key]!, 0) +
        districts.unknown[key];
      expect(sum, key).toBe(odisha[key]);
    }
  });

  it('the fill plans only what is missing or wrong, and a second run finds nothing', async () => {
    const w = await worker({ state: 'Odisha', city: 'Rourkela', district: null });
    const out = await worker({ state: 'Bihar', city: 'Patna', district: 'Khordha' });
    const plan = await planDistrictFill();
    expect(plan).toContainEqual({
      table: 'worker',
      id: w.id,
      city: 'Rourkela',
      from: null,
      to: 'Sundargarh',
    });
    expect(plan).toContainEqual({ table: 'worker', id: out.id, city: 'Patna', from: 'Khordha', to: null });
    await applyDistrictFill(plan);
    expect((await prisma.workerProfile.findUniqueOrThrow({ where: { userId: w.id } })).district).toBe(
      'Sundargarh',
    );
    const again = await planDistrictFill();
    expect(again.filter((c) => c.to !== null)).toEqual([]);
  });
});

describe('towns (plan M6)', () => {
  it('counts a town once whatever its spelling', async () => {
    const body = await get('/stats/towns');
    const kohima = body.towns.filter(
      (t: { city: string; state: string }) => t.city.toLowerCase() === 'kohima' && t.state === 'Nagaland',
    );
    expect(kohima).toHaveLength(1);
    expect(kohima[0].workers).toBe(3);
  });
});

describe('movement lines (plan M8)', () => {
  it('lines + local + unknown = all hires, and shows the Nagaland route', async () => {
    const body = await get('/stats/flows');
    const lines = body.routes.reduce((n: number, r: { hires: number }) => n + r.hires, 0);
    expect(lines).toBe(body.moved);
    expect(body.localTotal + body.moved + body.unknownHome + body.unknownWork).toBe(body.hires);
    expect(body.routes).toContainEqual({ from: 'Nagaland', to: 'Puducherry', hires: 1 });
    expect(body.local).toContainEqual({ state: 'Nagaland', hires: 1 });
    expect(body.routes.some((r: { from: string; to: string }) => r.from === r.to)).toBe(false);
  });
});

describe('public counter (plan M9)', () => {
  it('rounds down and hides 1–4', () => {
    expect([0, 3, 7, 19, 47, 312, 1234, 12_345].map(roundDown)).toEqual([0, 3, 7, 19, 45, 310, 1200, 12_000]);
    expect([0, 1, 4, 5].map(publicCount)).toEqual([0, '<5', '<5', 5]);
  });

  it('needs no login and shows only totals per state', async () => {
    const res = await request(app).get('/api/v1/public/reach');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=3600');
    expect(Object.keys(res.body).sort()).toEqual(['asOf', 'states', 'totals', 'version']);
    expect(Object.keys(res.body.totals).sort()).toEqual([
      'openJobs',
      'openings',
      'peopleHired',
      'states',
      'workers',
    ]);
    for (const s of res.body.states) {
      expect(Object.keys(s).sort()).toEqual(['jobs', 'state', 'workers']);
      for (const v of [s.workers, s.jobs]) expect(v === '<5' || (typeof v === 'number' && v >= 0)).toBe(true);
    }
    expect(res.body.states).toContainEqual({ state: 'Nagaland', workers: '<5', jobs: '<5' });
    expect(JSON.stringify(res.body)).not.toContain(word);
  });

  it('a browser may read it only from an allowed site', async () => {
    const allowed = await request(app).get('/api/v1/public/reach').set('Origin', 'http://localhost:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    const other = await request(app).get('/api/v1/public/reach').set('Origin', 'https://elsewhere.example');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('sample accounts (made-up people with real-looking emails)', () => {
  it('get no emailed codes and cannot be taken over with Google', async () => {
    const hr = await prisma.user.findFirstOrThrow({ where: { email: 'hr@konarkengineering.in' } });
    expect(hr.googleId).toMatch(/^sample:/);
    // Forgot password answers the same as always, but nothing is sent.
    const before = await prisma.emailCode.count({ where: { userId: hr.id } });
    await request(app).post('/api/v1/auth/forgot-password').send({ email: hr.email });
    expect(await prisma.emailCode.count({ where: { userId: hr.id } })).toBe(before);
  });
});
