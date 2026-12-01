import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { app, authHeader, adminUser, createEmployer, createJobInDb, createWorker } from './helpers.js';

const API = '/api/v1';

const setup = async (verification: 'pending' | 'approved' = 'pending') => {
  const { company, user } = await createEmployer({ verification });
  const auth = await authHeader(user);
  const save = (body: object) => request(app).patch(`${API}/employer/company`).set(auth).send(body);
  return { company, auth, save };
};
const other = (customSector?: unknown) => ({ sector: 'other', customSector });

afterAll(async () => {
  await prisma.$disconnect();
});

describe('industry "Other" with the typed name', () => {
  it('saves the cleaned text and keeps it when other fields change', async () => {
    const { save } = await setup();
    expect((await save(other('  Textiles   & garments '))).body).toMatchObject(other('Textiles & garments'));
    expect((await save({ about: 'Hello' })).body.customSector).toBe('Textiles & garments');
    expect((await save({ sector: 'other' })).body.customSector).toBe('Textiles & garments');
    expect((await save({ customSector: 'Cement' })).body).toMatchObject(other('Cement'));
  });

  it.each([undefined, null, '', '   '])('needs the text: %j', async (text) => {
    const { save } = await setup();
    const res = await save(other(text));
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('CUSTOM_SECTOR_NEEDED');
  });

  it('does not let the text be removed while the industry is "other"', async () => {
    const { save } = await setup();
    await save(other('Cement'));
    expect((await save({ customSector: '' })).status).toBe(422);
  });

  it.each(['A', 'x'.repeat(51), '=1+1', '@cement', '42', 'Call 9876543210', 'A <b>', 'Other', 'others', 5])(
    'refuses %j',
    async (text) => {
      const { save } = await setup();
      expect((await save(other(text))).status).toBe(422);
    },
  );

  it.each(['Food & beverages', '3D printing', 'कपड़ा उद्योग', 'ସିମେଣ୍ଟ', 'constructor', 'x'.repeat(50)])(
    'accepts %s',
    async (text) => {
      const { save } = await setup();
      expect((await save(other(text))).body).toMatchObject(other(text));
    },
  );

  it.each([
    ['mining', 'mining'],
    ['Oil & Gas', 'petroleum'],
    ['oil and gas', 'petroleum'],
    ['Aluminium & Metals', 'metals'],
    ['Shipping & Ports', 'shipping'],
  ])('a typed name from the list (%s) becomes that industry', async (text, sector) => {
    const { save } = await setup();
    const res = await save(other(text));
    expect(res.body.sector).toBe(sector);
    expect(res.body.customSector).toBeUndefined();
  });

  it('clears the text when another industry is chosen or sent with it', async () => {
    const { save } = await setup();
    await save(other('Cement'));
    expect((await save({ sector: 'mining' })).body.customSector).toBeUndefined();
    expect((await save({ sector: 'mining', customSector: 'Cement' })).body.customSector).toBeUndefined();
    expect((await save({ customSector: 'Cement' })).body.customSector).toBeUndefined();
  });

  it('does not send an approved company back for review', async () => {
    const { save } = await setup('approved');
    expect((await save(other('Cement'))).body.verification).toBe('approved');
  });

  it('is shown to the admin', async () => {
    const { company, save } = await setup();
    await save(other('Cement'));
    const admin = await authHeader(await adminUser());
    const res = await request(app).get(`${API}/admin/verifications?status=pending`).set(admin);
    const item = res.body.find((row: { id: string }) => row.id === company.id);
    expect(item.subtitle).toBe('Cement · Cuttack');
  });

  it('is on its jobs, searchable, filterable, and follows later changes', async () => {
    const { company, save } = await setup('approved');
    const word = `Zinc${Date.now().toString(36).replace(/\d/g, 'q')}`;
    await save(other(word));
    const job = await createJobInDb(company.id, { title: 'Operator', sector: 'other' });
    const worker = await authHeader(await createWorker('Sector Worker'));
    const jobs = (query: string) => request(app).get(`${API}/jobs?${query}`).set(worker);
    const get = () => request(app).get(`${API}/jobs/${job.id}`).set(worker);

    expect((await jobs(`q=${word.toLowerCase()}`)).body.items).toMatchObject([
      { id: job.id, customSector: word },
    ]);
    expect((await jobs(`q=${word}&sector=other`)).body.total).toBe(1);
    expect((await jobs(`q=${word}&sector=metals`)).body.total).toBe(0);
    const companies = await request(app).get(`${API}/companies?q=${word}&sector=other`).set(worker);
    expect(companies.body).toMatchObject([{ company: { id: company.id, customSector: word } }]);
    expect((await request(app).get(`${API}/public/jobs/${job.id}`)).body.customSector).toBe(word);

    await save({ customSector: 'Cement' });
    expect((await get()).body.customSector).toBe('Cement');
    await save({ sector: 'mining' });
    expect((await get()).body).toMatchObject({ sector: 'mining' });
    expect((await get()).body.customSector).toBeUndefined();
  });

  it('a job in a listed industry never shows the typed one', async () => {
    const { company, save } = await setup('approved');
    const job = await createJobInDb(company.id, { title: 'Fitter', sector: 'metals' });
    await save(other('Cement'));
    const res = await request(app).get(`${API}/public/jobs/${job.id}`);
    expect(res.body.sector).toBe('metals');
    expect(res.body.customSector).toBeUndefined();
  });

  it('HR can post a job under "other"', async () => {
    const { auth, save } = await setup();
    await save(other('Cement'));
    const res = await request(app)
      .post(`${API}/employer/jobs`)
      .set(auth)
      .send({ title: 'Kiln operator', trade: 'other', sector: 'other', location: { city: 'Cuttack' } });
    expect(res.status).toBe(201);
    expect(res.body.customSector).toBe('Cement');
  });

  it('is left out of the landing feed', async () => {
    const { company } = await setup('approved');
    const job = await createJobInDb(company.id, { sector: 'other' });
    const listed = await createJobInDb(company.id, { sector: 'metals' });
    const feed = (await request(app).get(`${API}/public/feed`)).body;
    const ids = feed.jobs.map((row: { id: string }) => row.id);
    expect(ids).toContain(listed.id);
    expect(ids).not.toContain(job.id);
    expect(feed.bySector.other).toBeUndefined();
  });
});
