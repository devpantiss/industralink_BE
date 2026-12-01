import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import type { User } from '../src/generated/prisma/client.js';
import {
  adminUser,
  app,
  authHeader,
  createEmployer,
  createJobInDb,
  createWorker,
  uniqueWord,
} from './helpers.js';

const API = '/api/v1/employer/talent';
type Auth = { Authorization: string };

let hr: User;
let companyId: string;
let auth: Auth;
const word = uniqueWord(); // only this file's workers have it as a skill

/** A worker who finished sign-up and has the file's own skill. */
async function worker(name: string, profile: object = {}, user: object = {}) {
  const created = await createWorker(name);
  await prisma.user.update({ where: { id: created.id }, data: { onboarded: true, ...user } });
  await prisma.workerProfile.update({ where: { userId: created.id }, data: { skills: [word], ...profile } });
  return created;
}
const search = (query = '', as = auth) => request(app).get(`${API}?q=${word}${query}`).set(as);
const names = async (query = '') => (await search(query)).body.map((w: { name: string }) => w.name);
const invite = (workerId: string, jobId: unknown, as = auth) =>
  request(app).post(`${API}/${workerId}/invite`).set(as).send({ jobId });
const setSwitch = (talentSearchEnabled: boolean) =>
  prisma.platformSettings.upsert({
    where: { id: 1 },
    create: { id: 1, talentSearchEnabled },
    update: { talentSearchEnabled },
  });

beforeAll(async () => {
  const made = await createEmployer({ verification: 'approved' });
  hr = made.user;
  companyId = made.company.id;
  auth = await authHeader(hr);
});

afterEach(async () => {
  await setSwitch(true);
  await prisma.user.deleteMany({ where: { workerProfile: { skills: { has: word } } } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('who can search', () => {
  it('needs an employer', async () => {
    expect((await request(app).get(API)).status).toBe(401);
    for (const user of [await createWorker(), await adminUser()]) {
      expect((await search('', await authHeader(user))).status).toBe(403);
    }
  });

  it.each(['pending', 'rejected'] as const)('refuses a %s company, for invites too', async (verification) => {
    const other = await createEmployer({ verification });
    const otherAuth = await authHeader(other.user);
    const job = await createJobInDb(other.company.id);
    const w = await worker('Ravi');
    for (const res of [await search('', otherAuth), await invite(w.id, job.id, otherAuth)]) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('NOT_VERIFIED');
    }
  });

  it("follows the admin's switch", async () => {
    const w = await worker('Ravi');
    const job = await createJobInDb(companyId);
    await setSwitch(false);
    for (const res of [await search(), await invite(w.id, job.id)]) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('DISABLED');
    }
  });
});

describe('who can be found', () => {
  it('never sends private details', async () => {
    const w = await worker(
      'Ravi',
      {
        trade: 'other',
        customTrade: 'Mason',
        city: 'Angul',
        state: 'Odisha',
        address: 'Lane 4',
        pincode: '759122',
        dob: new Date('1990-01-01'),
        gender: 'male',
        expectedPay: 20000,
      },
      { email: `${word}@worker.demo` },
    );
    const [row] = (await search()).body;
    expect(Object.keys(row).sort()).toEqual(
      [
        'appliedTo',
        'availability',
        'customTrade',
        'expectedPay',
        'invitedTo',
        'languages',
        'licences',
        'location',
        'name',
        'qualifications',
        'skills',
        'trade',
        'userId',
        'willingToRelocate',
      ].sort(),
    );
    const text = JSON.stringify(row);
    for (const secret of [w.phone!, w.phone!.slice(3), '@worker.demo', 'Lane 4', '759122', '1990']) {
      expect(text).not.toContain(secret);
    }
  });

  it('hides blocked, deleted, unfinished and hidden workers', async () => {
    await worker('Blocked', {}, { status: 'blocked' });
    await worker('Deleted', {}, { deletedAt: new Date() });
    await worker('Unfinished', {}, { onboarded: false });
    const hidden = await worker('Hidden');
    await prisma.userSettings.update({ where: { userId: hidden.id }, data: { visibleToEmployers: false } });
    await worker('Shown');
    expect(await names()).toEqual(['Shown']);
  });
});

describe('search', () => {
  it('finds part of a skill, licence, education, trade, typed trade or name; every word must match', async () => {
    await worker('Asha Nayak', {
      skills: [word, 'MIG welding'],
      licences: ['DGMS First Aid'],
      qualifications: ['ITI'],
      trade: 'machine_operator',
    });
    await worker('Binod', { trade: 'other', customTrade: 'Plumber' });
    for (const q of ['mig', 'dgms', 'iti', 'nayak', 'machine', 'machine operator', 'MIG dgms']) {
      expect(await names(` ${q}`)).toEqual(['Asha Nayak']);
    }
    expect(await names(' plumb')).toEqual(['Binod']);
    expect(await names(' mig plumber')).toEqual([]);
  });

  it.each(['%25', '_', '%5C', "'", '%22', '%27%3B--'])('treats %s as plain text', async (q) => {
    await worker('Asha');
    const res = await search(` ${q}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('filters by trade and experience', async () => {
    await worker('A', { trade: 'welder', experience: '3_5' });
    await worker('B', { trade: 'fitter', experience: '3_5' });
    expect(await names('&trade=welder')).toEqual(['A']);
    expect(await names('&trade=welder&experience=fresher')).toEqual([]);
    expect((await names('&trade=&experience=&city=')).sort()).toEqual(['A', 'B']);
  });

  it('city: people living there first, then those ready to move, only when asked', async () => {
    await worker('Local', { city: 'Angul', state: 'Odisha', willingToRelocate: true });
    await worker('Mover', { city: 'Pune', state: 'Maharashtra', willingToRelocate: true });
    await worker('Stays', { city: 'Pune', state: 'Maharashtra' });
    expect(await names('&city=angul')).toEqual(['Local']);
    expect(await names('&city=odisha')).toEqual(['Local']);
    expect(await names('&city=angul&relocate=false')).toEqual(['Local']);
    expect(await names('&city=angul&relocate=true')).toEqual(['Local', 'Mover']);
  });

  it.each(['trade=astronaut', 'experience=9', `city=${'x'.repeat(81)}`])(
    'refuses %s (422)',
    async (query) => {
      expect((await search(`&${query}`)).status).toBe(422);
    },
  );

  it('works without any filter', async () => {
    await worker('Anyone');
    const res = await request(app).get(API).set(auth);
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body.length).toBeLessThanOrEqual(100);
  });
});

describe('invite', () => {
  it('saves it, notifies the worker once, and shows it only to this company', async () => {
    const w = await worker('Ravi');
    const job = await createJobInDb(companyId, { title: 'Fitter', city: 'Angul' });
    expect((await invite(w.id, job.id)).body).toEqual({ ok: true });

    const again = await invite(w.id, job.id);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('ALREADY_INVITED');

    const notices = await prisma.notification.findMany({ where: { userId: w.id } });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ link: `/worker/jobs/${job.id}` });
    expect(notices[0]!.body).toContain('for Fitter in Angul');

    expect((await search()).body[0].invitedTo).toEqual([job.id]);
    const other = await createEmployer({ verification: 'approved' });
    expect((await search('', await authHeader(other.user))).body[0].invitedTo).toEqual([]);
  });

  it('two at the same moment: one wins', async () => {
    const w = await worker('Ravi');
    const job = await createJobInDb(companyId);
    const results = await Promise.all([invite(w.id, job.id), invite(w.id, job.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.notification.count({ where: { userId: w.id } })).toBe(1);
  });

  it('refuses someone who already applied, and shows it in the list', async () => {
    const w = await worker('Ravi');
    const job = await createJobInDb(companyId);
    await prisma.application.create({ data: { jobId: job.id, workerId: w.id, sentWith: 'profile' } });
    const res = await invite(w.id, job.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ALREADY_APPLIED');
    expect((await search()).body[0].appliedTo).toEqual([job.id]);
  });

  it.each([
    ['draft', { status: 'draft' }],
    ['closed', { status: 'closed' }],
    ['removed', { removedByAdmin: true }],
    ['past its last date', { deadline: new Date('2020-01-01') }],
  ])('refuses a job that is %s', async (_name, data) => {
    const w = await worker('Ravi');
    const job = await createJobInDb(companyId, data);
    expect((await invite(w.id, job.id)).status).toBe(410);
  });

  it("refuses another company's job, hidden workers, and bad ids", async () => {
    const w = await worker('Ravi');
    const job = await createJobInDb(companyId);
    const other = await createEmployer({ verification: 'approved' });
    const theirs = await createJobInDb(other.company.id);
    expect((await invite(w.id, theirs.id)).status).toBe(404);
    expect((await invite(randomUUID(), job.id)).status).toBe(404);
    expect((await invite('abc', job.id)).status).toBe(404);
    expect((await invite(hr.id, job.id)).status).toBe(404);
    expect((await invite(w.id, 'abc')).status).toBe(422);
    expect((await invite(w.id, undefined)).status).toBe(422);
    await prisma.userSettings.update({ where: { userId: w.id }, data: { visibleToEmployers: false } });
    expect((await invite(w.id, job.id)).status).toBe(404);
    expect(await prisma.notification.count({ where: { userId: w.id } })).toBe(0);
  });

  it('is limited to 60 an hour', async () => {
    const other = await createEmployer({ verification: 'approved' });
    const otherAuth = await authHeader(other.user);
    for (let i = 0; i < 60; i++) await invite(randomUUID(), randomUUID(), otherAuth);
    expect((await invite(randomUUID(), randomUUID(), otherAuth)).status).toBe(429);
  });
});
