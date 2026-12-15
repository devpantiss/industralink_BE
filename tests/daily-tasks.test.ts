import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { DAY_MS, todayInIndia } from '../src/lib/dates.js';
import { runDailyTasks } from '../src/modules/maintenance/daily-tasks.js';
import { app, createEmployer, createJobInDb } from './helpers.js';

const daysFromToday = (days: number) => new Date(todayInIndia().getTime() + days * DAY_MS);

async function companyWithHr() {
  const { company, user } = await createEmployer({ verification: 'approved' });
  await prisma.user.update({ where: { id: user.id }, data: { status: 'active' } });
  return { company, hr: user };
}

describe('closing jobs after their last date', () => {
  it('closes live jobs whose last date has passed, and tells HR', async () => {
    const { company, hr } = await companyWithHr();
    const expired = await createJobInDb(company.id, { title: 'Expired fitter', deadline: daysFromToday(-1) });
    const lastDayToday = await createJobInDb(company.id, { deadline: daysFromToday(0) });
    const noDeadline = await createJobInDb(company.id, { deadline: null });
    const oldDraft = await createJobInDb(company.id, { status: 'draft', deadline: daysFromToday(-5) });

    await runDailyTasks();

    const status = async (id: string) => (await prisma.job.findUniqueOrThrow({ where: { id } })).status;
    expect(await status(expired.id)).toBe('closed');
    expect(await status(lastDayToday.id)).toBe('active'); // workers can still apply today
    expect(await status(noDeadline.id)).toBe('active');
    expect(await status(oldDraft.id)).toBe('draft');

    const notices = await prisma.notification.findMany({ where: { userId: hr.id } });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ title: 'Job closed', link: `/employer/jobs/${expired.id}` });
    expect(notices[0]!.body).toContain('Expired fitter closed because its last date to apply has passed');

    // Running again changes nothing and sends nothing new.
    await runDailyTasks();
    expect(await prisma.notification.count({ where: { userId: hr.id } })).toBe(1);
  });

  it('deletes logins that ended more than 30 days ago', async () => {
    const { hr } = await companyWithHr();
    const old = new Date(Date.now() - 31 * DAY_MS);
    const recent = new Date(Date.now() - 2 * DAY_MS);
    const later = new Date(Date.now() + DAY_MS);
    await prisma.session.create({ data: { userId: hr.id, expiresAt: old } }); // ran out long ago
    await prisma.session.create({ data: { userId: hr.id, expiresAt: later, revokedAt: old } }); // logged out long ago
    const recentLogout = await prisma.session.create({ data: { userId: hr.id, expiresAt: later, revokedAt: recent } });

    await runDailyTasks();

    const left = await prisma.session.findMany({ where: { userId: hr.id }, select: { id: true } });
    expect(left.map((row) => row.id)).toEqual([recentLogout.id]);
  });
});

describe('GET /internal/daily (Vercel Cron)', () => {
  it('runs only with the cron secret', async () => {
    await request(app).get('/api/v1/internal/daily').expect(404);
    await request(app).get('/api/v1/internal/daily').set('Authorization', 'Bearer wrong-secret-12345').expect(404);

    const res = await request(app)
      .get('/api/v1/internal/daily')
      .set('Authorization', 'Bearer test-cron-secret-1234')
      .expect(200);
    expect(res.body).toEqual({
      jobsClosed: expect.any(Number),
      sessionsDeleted: expect.any(Number),
      codesDeleted: expect.any(Number),
    });
  });
});
