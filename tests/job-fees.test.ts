import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { app, authHeader, createEmployer, jobInput } from './helpers.js';

const API = '/api/v1/employer/jobs';

async function hrLogin() {
  const { user } = await createEmployer({ verification: 'approved' });
  await prisma.user.update({ where: { id: user.id }, data: { status: 'active' } });
  return authHeader(user);
}

describe('jobs that ask workers for money', () => {
  it("can't be published, and the answer names the wording", async () => {
    const hr = await hrLogin();
    const res = await request(app)
      .post(API)
      .set(hr)
      .send(jobInput({ requirements: ['Pay ₹500 registration fee on joining'] }))
      .expect(422);
    expect(res.body.code).toBe('ASKS_FOR_MONEY');
    expect(res.body.message).toBe(
      'Workers must never pay to get a job. Remove this wording to publish: "registration fee".',
    );
  });

  it('can be saved as a draft, but not published until the wording is gone', async () => {
    const hr = await hrLogin();
    const walkIn = { date: '2030-01-10', time: '09:00', address: 'Gate 2', bring: 'Security deposit of ₹1000' };
    const draft = await request(app)
      .post(API)
      .set(hr)
      .send(jobInput({ status: 'draft', jobType: 'walk_in', walkIn }))
      .expect(201);

    const publish = await request(app).patch(`${API}/${draft.body.id}`).set(hr).send({ status: 'active' });
    expect(publish.status).toBe(422);
    expect(publish.body.message).toContain('"security deposit"');

    await request(app)
      .patch(`${API}/${draft.body.id}`)
      .set(hr)
      .send({ status: 'active', walkIn: { ...walkIn, bring: 'ITI certificate' } })
      .expect(200);
  });

  it('checks a live job again when it is edited', async () => {
    const hr = await hrLogin();
    const job = await request(app).post(API).set(hr).send(jobInput()).expect(201);
    const res = await request(app)
      .patch(`${API}/${job.body.id}`)
      .set(hr)
      .send({ responsibilities: ['Joining fee required before training'] })
      .expect(422);
    expect(res.body.code).toBe('ASKS_FOR_MONEY');

    // Closing it is always fine.
    await request(app).patch(`${API}/${job.body.id}`).set(hr).send({ status: 'closed' }).expect(200);
  });

  it('allows wording that promises no fees', async () => {
    const hr = await hrLogin();
    await request(app)
      .post(API)
      .set(hr)
      .send(jobInput({ requirements: ['No registration fee, zero deposit'] }))
      .expect(201);
  });
});
