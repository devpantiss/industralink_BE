import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import {
  applyStateCleanup,
  cleanupReportCsv,
  planStateCleanup,
  type StateCleanupPlan,
} from '../src/modules/maintenance/state-cleanup.js';
import { createEmployer, createJobInDb, createWorker } from './helpers.js';

/** Rows saved before the state list existed, written straight to the database. */
const ids: Record<string, string> = {};

beforeAll(async () => {
  const worker = async (
    key: string,
    data: { state: string | null; city?: string | null; pincode?: string | null },
  ) => {
    const user = await createWorker();
    await prisma.workerProfile.update({ where: { userId: user.id }, data });
    ids[key] = user.id;
  };
  await worker('renamed', { state: 'orissa ', city: 'Angul' });
  await worker('code', { state: 'OD' });
  await worker('hindi', { state: 'ओडिशा' });
  await worker('fromCity', { state: null, city: 'Rourkela' });
  await worker('fromPincode', { state: 'Other', city: 'Small Village', pincode: '831001' });
  await worker('otherCleared', { state: 'Other', city: 'Small Village' });
  await worker('blankCleared', { state: '   ' });
  await worker('alreadyFine', { state: 'Odisha', city: 'Angul' });
  await worker('nothing', { state: null });
  await worker('problem', { state: 'asdf', city: 'Angul' });

  const { company } = await createEmployer();
  await prisma.company.update({ where: { id: company.id }, data: { state: 'Jharkand' } });
  ids.company = company.id;

  ids.job = (await createJobInDb(company.id, { state: 'U.P.', city: 'Noida' })).id;
  ids.jobOther = (await createJobInDb(company.id, { state: 'Other', city: 'Small Village' })).id;
  ids.jobProblem = (await createJobInDb(company.id, { state: 'zzz', city: 'Small Village' })).id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

/** Only this file's rows: the test database also has rows from other tests. */
function mine(plan: StateCleanupPlan) {
  const own = new Set(Object.values(ids));
  return {
    changes: plan.changes.filter((c) => own.has(c.id)),
    problems: plan.problems.filter((p) => own.has(p.id)),
  };
}

const changeOf = (plan: ReturnType<typeof mine>, key: string) => plan.changes.find((c) => c.id === ids[key]);

describe('state cleanup', () => {
  it('plans every fix and changes nothing yet', async () => {
    const plan = mine(await planStateCleanup());

    expect(changeOf(plan, 'renamed')).toMatchObject({ from: 'orissa ', to: 'Odisha', reason: 'renamed' });
    expect(changeOf(plan, 'code')).toMatchObject({ to: 'Odisha', reason: 'renamed' });
    expect(changeOf(plan, 'hindi')).toMatchObject({ to: 'Odisha', reason: 'renamed' });
    expect(changeOf(plan, 'fromCity')).toMatchObject({ from: null, to: 'Odisha', reason: 'filled' });
    expect(changeOf(plan, 'fromPincode')).toMatchObject({ from: 'Other', to: 'Jharkhand', reason: 'filled' });
    expect(changeOf(plan, 'otherCleared')).toMatchObject({ from: 'Other', to: null, reason: 'cleared' });
    expect(changeOf(plan, 'blankCleared')).toMatchObject({ from: '   ', to: null, reason: 'cleared' });
    expect(changeOf(plan, 'company')).toMatchObject({ table: 'company', to: 'Jharkhand', reason: 'renamed' });
    expect(changeOf(plan, 'job')).toMatchObject({ table: 'job', to: 'Uttar Pradesh' });
    expect(changeOf(plan, 'jobOther')).toMatchObject({
      table: 'job',
      from: 'Other',
      to: '',
      reason: 'cleared',
    });

    expect(changeOf(plan, 'alreadyFine')).toBeUndefined();
    expect(changeOf(plan, 'nothing')).toBeUndefined();

    expect(plan.problems.map((p) => p.id).sort()).toEqual([ids.problem, ids.jobProblem].sort());
    expect(changeOf(plan, 'problem')).toBeUndefined();

    const saved = await prisma.workerProfile.findUniqueOrThrow({ where: { userId: ids.renamed } });
    expect(saved.state).toBe('orissa ');
  });

  it('the report lists changes and the rows that need a person', async () => {
    const csv = cleanupReportCsv({
      checked: { worker: 0, company: 0, job: 0 },
      ...mine(await planStateCleanup()),
    });
    expect(csv.split('\n')[0]).toBe('type,table,id,saved_state,new_state,city,pincode');
    expect(csv).toContain(`renamed,worker,${ids.renamed},"orissa ","Odisha"`);
    expect(csv).toContain(`needs_a_person,worker,${ids.problem},"asdf","","Angul",""`);
  });

  it('the report cannot run as a formula in Excel', () => {
    const csv = cleanupReportCsv({
      checked: { worker: 0, company: 0, job: 0 },
      changes: [],
      problems: [{ table: 'worker', id: 'x', state: '=HYPERLINK("bad")', city: '+1', pincode: null }],
    });
    expect(csv).toContain(`needs_a_person,worker,x,"'=HYPERLINK(""bad"")","","'+1",""`);
  });

  it('applies everything in one go, leaves problems alone, and a second run finds nothing', async () => {
    const before = mine(await planStateCleanup());
    expect(await applyStateCleanup(before.changes)).toBe(before.changes.length);

    const workers = await prisma.workerProfile.findMany({
      where: { userId: { in: Object.values(ids) } },
      select: { userId: true, state: true },
    });
    const stateOf = (key: string) => workers.find((w) => w.userId === ids[key])?.state;
    expect(stateOf('renamed')).toBe('Odisha');
    expect(stateOf('fromPincode')).toBe('Jharkhand');
    expect(stateOf('otherCleared')).toBeNull();
    expect(stateOf('problem')).toBe('asdf');
    expect((await prisma.company.findUniqueOrThrow({ where: { id: ids.company } })).state).toBe('Jharkhand');
    expect((await prisma.job.findUniqueOrThrow({ where: { id: ids.jobOther } })).state).toBe('');

    const after = mine(await planStateCleanup());
    expect(after.changes).toEqual([]);
    expect(after.problems).toHaveLength(2);
  });

  it('applying nothing saves nothing', async () => {
    expect(await applyStateCleanup([])).toBe(0);
  });
});
