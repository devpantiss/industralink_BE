import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { adminUser, app, authHeader, createEmployer, createJobInDb, createWorker } from './helpers.js';

const API = '/api/v1';
type Auth = { Authorization: string };

/** A shortlisted worker and the company's HR, so both can write. */
async function openChat() {
  const { company, user: hrUser } = await createEmployer({ verification: 'approved' });
  await prisma.user.update({ where: { id: hrUser.id }, data: { status: 'active', name: 'Priya HR' } });
  const job = await createJobInDb(company.id, { title: 'Crane operator' });
  const workerUser = await createWorker('Sunil Oram');
  const worker = await authHeader(workerUser);
  const hr = await authHeader(hrUser);

  await request(app).post(`${API}/jobs/${job.id}/apply`).set(worker).send({}).expect(201);
  const { id } = await prisma.application.findFirstOrThrow({ where: { jobId: job.id, workerId: workerUser.id } });
  await request(app).patch(`${API}/employer/applications/${id}`).set(hr).send({ stage: 'shortlisted' }).expect(200);
  return { id, job, company, worker, hr, workerUser };
}

const send = (auth: Auth, id: string, text: string) =>
  request(app).post(`${API}/messages/${id}`).set(auth).send({ text }).expect(201);
const messagesOf = async (auth: Auth, id: string) =>
  (await request(app).get(`${API}/messages/${id}`).set(auth).expect(200)).body.messages as {
    text: string;
    moneyWarning?: boolean;
  }[];
const report = (auth: Auth, id: string, body: object) =>
  request(app).post(`${API}/messages/${id}/report`).set(auth).send(body);

describe('money warning in chat', () => {
  it("flags the company's messages about payments, only for the worker", async () => {
    const chat = await openChat();
    await send(chat.hr, chat.id, 'Please send ₹500 on GPay to confirm your seat');
    await send(chat.hr, chat.id, 'Interview is at 10 am');
    await send(chat.worker, chat.id, 'Is there any fee?');

    const seenByWorker = await messagesOf(chat.worker, chat.id);
    expect(seenByWorker.map((m) => m.moneyWarning ?? false)).toEqual([true, false, false]);

    const seenByHr = await messagesOf(chat.hr, chat.id);
    expect(seenByHr.some((m) => m.moneyWarning)).toBe(false);
  });
});

describe('report this chat', () => {
  it('keeps a copy of the last 20 messages for the admin, and tells every admin', async () => {
    const chat = await openChat();
    for (let i = 1; i <= 22; i++) await send(i % 2 ? chat.hr : chat.worker, chat.id, `Message ${i}`);

    await report(chat.worker, chat.id, { reason: 'asks_money', details: 'HR asked for a deposit' }).expect(201);

    const admin = await authHeader(await adminUser());
    const reports = (await request(app).get(`${API}/admin/reports`).set(admin).expect(200)).body;
    const row = reports.find((r: { chat?: unknown[]; jobId: string }) => r.jobId === chat.job.id);
    expect(row).toMatchObject({
      jobTitle: 'Crane operator',
      reporterName: 'Sunil Oram',
      reason: 'asks_money',
      details: 'HR asked for a deposit',
      status: 'open',
    });
    expect(row.chat).toHaveLength(20);
    // Oldest first; odd messages came from HR.
    expect(row.chat[0]).toMatchObject({ from: 'employer', name: 'Priya HR', text: 'Message 3' });
    expect(row.chat[1]).toMatchObject({ from: 'worker', name: 'Sunil Oram', text: 'Message 4' });
    expect(row.chat.at(-1)).toMatchObject({ from: 'worker', text: 'Message 22' });

    const notice = await prisma.notification.findFirst({
      where: { userId: (await adminUser()).id, title: 'Chat reported' },
      orderBy: { createdAt: 'desc' },
    });
    expect(notice?.body).toBe(`A worker reported a chat about Crane operator (${chat.company.name}).`);
  });

  it('one open report per chat; only the worker in the chat can report it', async () => {
    const chat = await openChat();
    await report(chat.worker, chat.id, { reason: 'unsafe' }).expect(201);
    expect((await report(chat.worker, chat.id, { reason: 'unsafe' }).expect(409)).body.code).toBe('ALREADY_REPORTED');

    await report(chat.hr, chat.id, { reason: 'unsafe' }).expect(403);
    const stranger = await authHeader(await createWorker('Other Worker'));
    await report(stranger, chat.id, { reason: 'unsafe' }).expect(404);
    expect((await report(chat.worker, chat.id, { reason: 'other' }).expect(422)).body.message).toContain(
      'Tell us what is wrong.',
    );
  });

  it('the admin can remove the job from a chat report, which closes the chat', async () => {
    const chat = await openChat();
    await send(chat.hr, chat.id, 'Pay the joining fee first');
    await report(chat.worker, chat.id, { reason: 'asks_money' }).expect(201);
    const { id: reportId } = await prisma.jobReport.findFirstOrThrow({ where: { applicationId: chat.id } });

    const admin = await authHeader(await adminUser());
    await request(app).post(`${API}/admin/reports/${reportId}`).set(admin).send({ action: 'remove_job' }).expect(200);

    const opened = (await request(app).get(`${API}/messages/${chat.id}`).set(chat.worker).expect(200)).body;
    expect(opened.thread.canSend).toBe(false);
  });
});
