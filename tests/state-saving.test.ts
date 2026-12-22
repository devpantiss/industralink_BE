import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import {
  app,
  authHeader,
  createEmployer,
  createJobInDb,
  createWorker,
  jobInput,
  uniqueWord,
} from './helpers.js';

/** Every place a state is saved turns it into the proper name (lib/states.ts). */

afterAll(async () => {
  await prisma.$disconnect();
});

describe('worker profile state', () => {
  let userId: string;
  let auth: { Authorization: string };

  beforeAll(async () => {
    const worker = await createWorker();
    userId = worker.id;
    auth = await authHeader(worker);
  });

  const save = (body: object) => request(app).patch('/api/v1/worker/profile').set(auth).send(body);
  const savedState = async () => (await prisma.workerProfile.findUniqueOrThrow({ where: { userId } })).state;

  it.each([
    ['orissa ', 'Odisha'],
    ['OD', 'Odisha'],
    ['ओडिशा', 'Odisha'],
    ['Odissa', 'Odisha'],
    ['Jharkhand', 'Jharkhand'],
  ])('"%s" is saved as %s', async (typed, state) => {
    const res = await save({ location: { city: 'Somewhere', state: typed } });
    expect(res.status).toBe(200);
    expect(res.body.location).toEqual({ city: 'Somewhere', state });
    expect(await savedState()).toBe(state);
  });

  it('"Other" (older phone apps) takes the state from a known city', async () => {
    const res = await save({ location: { city: 'Rourkela', state: 'Other' } });
    expect(res.status).toBe(200);
    expect(res.body.location).toEqual({ city: 'Rourkela', state: 'Odisha', district: 'Sundargarh' });
  });

  it('no state and an unknown town: from the pincode sent with it', async () => {
    const res = await save({ location: { city: 'Small Village', state: '' }, pincode: '831001' });
    expect(res.status).toBe(200);
    expect(await savedState()).toBe('Jharkhand');
  });

  it('no state and an unknown town: from the pincode saved before', async () => {
    await save({ pincode: '751001' });
    const res = await save({ location: { city: 'Small Village', state: 'Other' } });
    expect(res.status).toBe(200);
    expect(await savedState()).toBe('Odisha');
  });

  it('nothing to go on: saved with no state', async () => {
    await save({ pincode: null });
    const res = await save({ location: { city: 'Small Village', state: 'Other' } });
    expect(res.status).toBe(200);
    expect(await savedState()).toBeNull();
    expect(res.body.location).toEqual({ city: 'Small Village', state: '' });
  });

  it('a chosen state is kept, even if the city is in another state', async () => {
    await save({ location: { city: 'Rourkela', state: 'Jharkhand' } });
    expect(await savedState()).toBe('Jharkhand');
  });

  it('text that names no state is refused and nothing changes', async () => {
    await save({ location: { city: 'Angul', state: 'Odisha' } });
    for (const state of ['asdf', 'Bhubaneswar, Maharashtra', 'x'.repeat(81)]) {
      const res = await save({ location: { city: 'Angul', state }, name: 'Changed Name' });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }
    const refused = await save({ location: { city: 'Angul', state: 'asdf' } });
    expect(refused.body.message).toBe(
      'location.state: We could not find the state "asdf". Choose it from the list.',
    );
    expect(await savedState()).toBe('Odisha');
  });

  it('location null clears city and state', async () => {
    const res = await save({ location: null });
    expect(res.status).toBe(200);
    const profile = await prisma.workerProfile.findUniqueOrThrow({ where: { userId } });
    expect([profile.city, profile.state]).toEqual([null, null]);
  });
});

describe('company state', () => {
  let auth: { Authorization: string };
  let companyId: string;

  beforeAll(async () => {
    const { company, user } = await createEmployer();
    companyId = company.id;
    auth = await authHeader(user);
  });

  const save = (body: object) => request(app).patch('/api/v1/employer/company').set(auth).send(body);
  const savedState = async () => (await prisma.company.findUniqueOrThrow({ where: { id: companyId } })).state;

  it('saves codes and old names as the proper name', async () => {
    expect((await save({ location: { city: 'Cuttack', state: 'OR' } })).body.location.state).toBe('Odisha');
    expect((await save({ location: { city: 'Mumbai', state: 'maharastra' } })).body.location.state).toBe(
      'Maharashtra',
    );
    expect(await savedState()).toBe('Maharashtra');
  });

  it('an empty state is filled from a known city', async () => {
    const res = await save({ location: { city: 'Jamshedpur', state: '' } });
    expect(res.status).toBe(200);
    expect(res.body.location).toEqual({ city: 'Jamshedpur', state: 'Jharkhand' });
  });

  it('refuses text that names two states', async () => {
    const res = await save({ location: { city: 'Cuttack', state: 'Bhubaneswar, Maharashtra' } });
    expect(res.status).toBe(422);
    expect(await savedState()).toBe('Jharkhand');
  });
});

describe('job state', () => {
  let auth: { Authorization: string };

  beforeAll(async () => {
    auth = await authHeader((await createEmployer({ verification: 'approved' })).user);
  });

  const create = (body: object) => request(app).post('/api/v1/employer/jobs').set(auth).send(body);
  const patch = (id: string, body: object) =>
    request(app).patch(`/api/v1/employer/jobs/${id}`).set(auth).send(body);

  it('saves the proper name', async () => {
    const res = await create(jobInput({ location: { city: 'Rourkela', state: 'orissa' } }));
    expect(res.status).toBe(201);
    expect(res.body.location).toEqual({ city: 'Rourkela', state: 'Odisha', district: 'Sundargarh' });
  });

  it('publishes with no state when the city is known', async () => {
    const res = await create(jobInput({ location: { city: 'Talcher', state: 'Other' } }));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'active', location: { city: 'Talcher', state: 'Odisha' } });
  });

  it('publishes with no state when the pincode is known', async () => {
    const res = await create(jobInput({ location: { city: 'Small Village', state: '' }, pincode: '492001' }));
    expect(res.status).toBe(201);
    expect(res.body.location.state).toBe('Chhattisgarh');
  });

  it('a draft may have no state; publishing it then needs one', async () => {
    const draft = await create(jobInput({ status: 'draft', location: { city: 'Small Village' } }));
    expect(draft.status).toBe(201);
    expect(draft.body.location).toEqual({ city: 'Small Village', state: '' });

    const publish = await patch(draft.body.id, { status: 'active' });
    expect(publish.status).toBe(422);
    expect(publish.body.message).toBe('Add the state of the work site before publishing.');

    const fixed = await patch(draft.body.id, {
      status: 'active',
      location: { city: 'Small Village', state: 'UP' },
    });
    expect(fixed.status).toBe(200);
    expect(fixed.body.location.state).toBe('Uttar Pradesh');
  });

  it('an edit with no state uses the pincode saved on the job', async () => {
    const draft = await create(jobInput({ status: 'draft', pincode: '769001' }));
    const res = await patch(draft.body.id, { location: { city: 'Small Village', state: '' } });
    expect(res.status).toBe(200);
    expect(res.body.location.state).toBe('Odisha');
  });

  it('refuses text that names no state', async () => {
    const res = await create(jobInput({ location: { city: 'Rourkela', state: 'zzz' } }));
    expect(res.status).toBe(422);
    expect(res.body.message).toBe(
      'location.state: We could not find the state "zzz". Choose it from the list.',
    );
  });
});

describe('search understands old names and other languages', () => {
  const word = uniqueWord();
  let workerAuth: { Authorization: string };
  let hrAuth: { Authorization: string };

  beforeAll(async () => {
    const employer = await createEmployer({ verification: 'approved' });
    hrAuth = await authHeader(employer.user);
    workerAuth = await authHeader(await createWorker());
    await createJobInDb(employer.company.id, { title: `${word} Odisha job`, city: 'Angul', state: 'Odisha' });
    await createJobInDb(employer.company.id, { title: `${word} Bihar job`, city: 'Patna', state: 'Bihar' });

    const worker = await createWorker('Odisha Worker');
    await prisma.user.update({ where: { id: worker.id }, data: { onboarded: true } });
    await prisma.workerProfile.update({
      where: { userId: worker.id },
      data: { skills: [word], city: 'Angul', state: 'Odisha' },
    });
  });

  const jobTitles = async (query: string) => {
    const res = await request(app).get(`/api/v1/jobs?${query}`).set(workerAuth);
    expect(res.status).toBe(200);
    return res.body.items.map((job: { title: string }) => job.title);
  };

  it.each(['Orissa', 'ओडिशा', 'ଓଡ଼ିଶା', 'odisha'])('job search box: %s', async (place) => {
    expect(await jobTitles(`q=${word}%20${encodeURIComponent(place)}`)).toEqual([`${word} Odisha job`]);
  });

  it.each(['Orissa', 'ओडिशा', 'Angul'])('job location box: %s', async (place) => {
    expect(await jobTitles(`q=${word}&city=${encodeURIComponent(place)}`)).toEqual([`${word} Odisha job`]);
  });

  it('a short code is not read as a state in search ("or" is a normal word)', async () => {
    expect(await jobTitles(`q=${word}&city=OR`)).toEqual([]);
  });

  it('talent search location box: Orissa', async () => {
    const res = await request(app).get(`/api/v1/employer/talent?q=${word}&city=Orissa`).set(hrAuth);
    expect(res.status).toBe(200);
    expect(res.body.map((w: { name: string }) => w.name)).toEqual(['Odisha Worker']);
  });
});
