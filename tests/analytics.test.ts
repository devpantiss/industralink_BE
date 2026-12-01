import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { todayInIndia } from '../src/lib/dates.js';
import { adminUser, app, authHeader, createEmployer, createJobInDb, createWorker } from './helpers.js';

const API = '/api/v1';
const DAY = 24 * 60 * 60 * 1000;
/** 00:00 of today in India. */
const indiaMidnight = () => todayInIndia().getTime() - 5.5 * 60 * 60 * 1000;

async function employer() {
  const made = await createEmployer({ verification: 'approved' });
  await prisma.user.update({ where: { id: made.user.id }, data: { status: 'active' } });
  return { ...made, auth: await authHeader(made.user) };
}
const analytics = (auth: { Authorization: string }) =>
  request(app).get(`${API}/employer/analytics`).set(auth);

type Stage = 'applied' | 'shortlisted' | 'interview' | 'offer' | 'hired' | 'rejected' | 'withdrawn';

/** An application with its timeline. */
async function apply(
  jobId: string,
  options: {
    stage?: Stage;
    events?: Stage[];
    state?: string | null;
    at?: Date;
    hiredAt?: Date;
    resume?: boolean;
  } = {},
) {
  const { stage = 'applied', events = [], state = 'Odisha', at = new Date(), hiredAt, resume } = options;
  const worker = await createWorker();
  await prisma.workerProfile.update({ where: { userId: worker.id }, data: { state } });
  return prisma.application.create({
    data: {
      jobId,
      workerId: worker.id,
      stage,
      createdAt: at,
      sentWith: resume ? 'document' : 'profile',
      events: {
        create: [
          ...events.map((type) => ({ type, createdAt: at })),
          ...(hiredAt ? [{ type: 'hired' as const, createdAt: hiredAt }] : []),
        ],
      },
    },
  });
}

describe('GET /employer/analytics', () => {
  it('a new company: zeros, no average, 8 empty weeks', async () => {
    const { auth } = await employer();
    const res = await analytics(auth).expect(200);
    expect(res.body).toMatchObject({
      totalApplicants: 0,
      hired: 0,
      fillRate: 0,
      avgDaysToHire: null,
      resumeShare: 0,
      byState: [],
      byJob: [],
    });
    expect(res.body.applicantsPerWeek).toHaveLength(8);
    expect(res.body.applicantsPerWeek.every((w: { count: number }) => w.count === 0)).toBe(true);
  });

  it('counts everyone who reached each step, also if rejected or withdrawn later', async () => {
    const { company, auth } = await employer();
    const busy = await createJobInDb(company.id, { title: 'Welder', openings: 4 });
    const quiet = await createJobInDb(company.id, { title: 'Fitter', openings: 1 });
    const now = Date.now();
    await apply(busy.id);
    await apply(busy.id, { stage: 'rejected', events: ['shortlisted', 'interview'] });
    await apply(busy.id, { stage: 'withdrawn', events: ['shortlisted'], resume: true });
    await apply(busy.id, { stage: 'offer' });
    await apply(busy.id, { stage: 'hired', at: new Date(now - 10 * DAY), hiredAt: new Date(now - 6 * DAY) });
    await apply(quiet.id, { stage: 'hired', at: new Date(now - 3 * DAY), hiredAt: new Date(now) });

    const { body } = await analytics(auth).expect(200);
    expect(body).toMatchObject({ totalApplicants: 6, hired: 2, avgDaysToHire: 3.5, resumeShare: 17 });
    expect(body.fillRate).toBe(40); // 2 of 5
    expect(body.byJob).toEqual([
      { jobId: busy.id, title: 'Welder', openings: 4, applied: 5, shortlisted: 4, interview: 3, hired: 1 },
      { jobId: quiet.id, title: 'Fitter', openings: 1, applied: 1, shortlisted: 1, interview: 1, hired: 1 },
    ]);
  });

  it('openings filled: only open jobs, and extra hires on one job do not fill another', async () => {
    const { company, auth } = await employer();
    const small = await createJobInDb(company.id, { openings: 1 });
    await createJobInDb(company.id, { openings: 3 });
    const closed = await createJobInDb(company.id, { openings: 10, status: 'closed' });
    const removed = await createJobInDb(company.id, { openings: 10, removedByAdmin: true });
    for (const id of [small.id, small.id, small.id, closed.id, removed.id])
      await apply(id, { stage: 'hired' });

    const { body } = await analytics(auth).expect(200);
    expect(body.fillRate).toBe(25); // 1 of 4
    expect(body.hired).toBe(5);
  });

  it('weeks are India days: today and the 6 days before are the last bar', async () => {
    const { company, auth } = await employer();
    const job = await createJobInDb(company.id);
    const midnight = indiaMidnight();
    await apply(job.id, { at: new Date(midnight) });
    await apply(job.id, { at: new Date(midnight - 6 * DAY) }); // first moment of this week
    await apply(job.id, { at: new Date(midnight - 6 * DAY - 1) }); // last moment of the week before
    await apply(job.id, { at: new Date(midnight - 55 * DAY) }); // first moment shown
    await apply(job.id, { at: new Date(midnight - 55 * DAY - 1) }); // too old for the chart

    const { body } = await analytics(auth).expect(200);
    expect(body.applicantsPerWeek.map((w: { count: number }) => w.count)).toEqual([1, 0, 0, 0, 0, 0, 1, 2]);
    expect(body.totalApplicants).toBe(5);
    const label = todayInIndia().toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
    expect(body.applicantsPerWeek[7].week).toBe(label);
  });

  it('states: most first, spelling differences together, missing as "Not given"', async () => {
    const { company, auth } = await employer();
    const job = await createJobInDb(company.id);
    for (const state of ['Odisha', 'Odisha', 'odisha ', 'ODISHA', 'Jammu and Kashmir', null, ' ']) {
      await apply(job.id, { state });
    }
    const { body } = await analytics(auth).expect(200);
    expect(body.byState).toEqual([
      { state: 'Odisha', count: 4 },
      { state: 'Not given', count: 2 },
      { state: 'Jammu and Kashmir', count: 1 },
    ]);
  });

  it('leaves out drafts and other companies', async () => {
    const mine = await employer();
    const other = await employer();
    await createJobInDb(mine.company.id, { status: 'draft', postedAt: null });
    await apply((await createJobInDb(other.company.id)).id);

    const { body } = await analytics(mine.auth).expect(200);
    expect(body).toMatchObject({ totalApplicants: 0, byJob: [], byState: [] });
  });

  it('is only for HR', async () => {
    await request(app).get(`${API}/employer/analytics`).expect(401);
    await analytics(await authHeader(await createWorker())).expect(403);
    await analytics(await authHeader(await adminUser())).expect(403);
  });
});
