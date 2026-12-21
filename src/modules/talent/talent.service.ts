import { prisma } from '../../db/prisma.js';
import { Prisma, type User } from '../../generated/prisma/client.js';
import { AppError, conflict, forbidden, notFound } from '../../lib/errors.js';
import { stateFromName } from '../../lib/states.js';
import { companyIdOf } from '../companies/company.service.js';
import { openJobWhere } from '../jobs/job.queries.js';
import { addNotifications, pushNotifications } from '../notifications/notification.service.js';
import { toTalentDto } from './talent.mapper.js';
import type { TalentSearchInput } from './talent.schemas.js';

/** Most workers one search returns. */
export const TALENT_LIMIT = 100;

/** Workers who may be found: finished sign-up, active, and "let companies find me" is on. */
const findableWhere = {
  user: {
    role: 'worker',
    status: 'active',
    deletedAt: null,
    onboarded: true,
    settings: { is: { visibleToEmployers: true } },
  },
} satisfies Prisma.WorkerProfileWhereInput;

/** Find workers is for approved companies, while the admin's switch is on. */
async function companyThatCanSearch(hr: User) {
  const companyId = companyIdOf(hr);
  const [settings, company] = await Promise.all([
    prisma.platformSettings.findUnique({ where: { id: 1 }, select: { talentSearchEnabled: true } }),
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true, verification: true } }),
  ]);
  if (settings && !settings.talentSearchEnabled) {
    throw forbidden('Find workers is turned off right now.', 'DISABLED');
  }
  if (company?.verification !== 'approved') {
    throw forbidden('You can find and invite workers after your company is verified.', 'NOT_VERIFIED');
  }
  return { id: companyId, name: company.name };
}

const contains = (value: string) => ({ contains: value, mode: 'insensitive' as const });

/**
 * Ids of workers matching every word. Raw SQL, because "MIG" must find "MIG welding" inside
 * the skill lists and Prisma can only match whole list items.
 */
async function idsMatching(q: string): Promise<string[]> {
  const words = q.split(/\s+/).filter(Boolean);
  const tests = words.map((word) => {
    const like = `%${word.replace(/[\\%_]/g, '\\$&')}%`;
    return Prisma.sql`concat_ws(' ', u."name", replace(w."trade", '_', ' '), w."customTrade", w."city", w."state",
      array_to_string(w."skills", ' '), array_to_string(w."licences", ' '),
      array_to_string(w."qualifications", ' ')) ILIKE ${like}`;
  });
  const rows = await prisma.$queryRaw<{ userId: string }[]>`
    SELECT w."userId" FROM "worker_profiles" w JOIN "users" u ON u."id" = w."userId"
    WHERE ${Prisma.join(tests, ' AND ')}`;
  return rows.map((row) => row.userId);
}

/** Newest profiles first. With a city, workers living there come before those ready to move. */
export async function searchTalent(hr: User, params: TalentSearchInput) {
  const company = await companyThatCanSearch(hr);

  const matches: Prisma.WorkerProfileWhereInput = {
    ...findableWhere,
    trade: params.trade,
    experience: params.experience,
    ...(params.q && { userId: { in: await idsMatching(params.q) } }),
  };
  const find = (where: Prisma.WorkerProfileWhereInput, take: number) =>
    prisma.workerProfile.findMany({
      where: { AND: [matches, where] },
      include: {
        user: { select: { name: true } },
        invites: { where: { companyId: company.id }, select: { jobId: true } },
        applications: { where: { job: { companyId: company.id } }, select: { jobId: true } },
      },
      orderBy: [{ updatedAt: 'desc' }, { userId: 'asc' }],
      take,
    });

  if (!params.city) return (await find({}, TALENT_LIMIT)).map(toTalentDto);

  // "Orissa" or "ओडिशा" also finds workers saved as Odisha.
  const state = stateFromName(params.city);
  const local = await find(
    {
      OR: [{ city: contains(params.city) }, { state: contains(params.city) }, ...(state ? [{ state }] : [])],
    },
    TALENT_LIMIT,
  );
  const left = TALENT_LIMIT - local.length;
  const movers =
    params.relocate && left > 0
      ? await find({ willingToRelocate: true, userId: { notIn: local.map((worker) => worker.userId) } }, left)
      : [];
  return [...local, ...movers].map(toTalentDto);
}

/** Sends the worker a notification with the job. They apply like anyone else. */
export async function inviteWorker(hr: User, workerId: string, jobId: string) {
  const company = await companyThatCanSearch(hr);

  const job = await prisma.job.findFirst({
    where: { id: jobId, companyId: company.id },
    select: { id: true, title: true, city: true },
  });
  if (!job) throw notFound('Job not found.');
  const isOpen = await prisma.job.count({ where: { AND: [{ id: jobId }, openJobWhere()] } });
  if (!isOpen) throw new AppError(410, 'JOB_CLOSED', 'This job is no longer accepting applications.');

  // Same answer for "hidden" and "doesn't exist", so nobody learns who turned it off.
  const worker = await prisma.workerProfile.findFirst({
    where: { userId: workerId, ...findableWhere },
    select: { userId: true },
  });
  if (!worker) throw notFound('This worker is not available any more.');

  const applied = await prisma.application.count({ where: { jobId, workerId } });
  if (applied) throw conflict('This worker has already applied to this job.', 'ALREADY_APPLIED');

  const notice = {
    userId: workerId,
    title: 'You are invited to apply',
    body: `${company.name} invited you to apply for ${job.title} in ${job.city}.`,
    link: `/worker/jobs/${job.id}`,
  };
  try {
    await prisma.$transaction(async (tx) => {
      await tx.invite.create({ data: { companyId: company.id, jobId, workerId, invitedById: hr.id } });
      await addNotifications([notice], tx);
    });
  } catch (error) {
    // Invited before, or two HR users at the same moment: one invite per worker and job.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw conflict('This worker was already invited to this job.', 'ALREADY_INVITED');
    }
    throw error;
  }
  pushNotifications([notice]);
}
