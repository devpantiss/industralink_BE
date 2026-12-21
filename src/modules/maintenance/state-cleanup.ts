import { prisma } from '../../db/prisma.js';
import { isNoState, resolveState } from '../../lib/states.js';

/**
 * One-time cleanup of the state saved before the state list existed (plan step M1.7).
 * Free text like "orissa ", "OD" or "Other" becomes the proper name, or is filled from the
 * city/pincode. Text that names no known state is only reported, never guessed.
 * Safe to run again: a second run finds nothing to change.
 */

export type PlaceTable = 'worker' | 'company' | 'job';

export interface StateChange {
  table: PlaceTable;
  id: string;
  from: string | null;
  to: string | null;
  /** renamed: "orissa" → Odisha. filled: empty → from city/pincode. cleared: "Other" → empty. */
  reason: 'renamed' | 'filled' | 'cleared';
}

export interface StateProblem {
  table: PlaceTable;
  id: string;
  state: string | null;
  city: string | null;
  pincode: string | null;
}

export interface StateCleanupPlan {
  checked: Record<PlaceTable, number>;
  changes: StateChange[];
  problems: StateProblem[];
}

interface PlaceRow {
  id: string;
  state: string | null;
  city: string | null;
  pincode: string | null;
}

/** What the saved value should be. Jobs store "" for no state, the others null. */
function planRow(table: PlaceTable, row: PlaceRow): StateChange | StateProblem | undefined {
  const empty = table === 'job' ? '' : null;
  const resolved = resolveState(row);
  if (resolved === undefined) return { table, ...row };

  const to = resolved ?? empty;
  if (to === row.state) return undefined;
  if (to === empty && !row.state?.trim()) {
    // Only whitespace or the other "empty" (null vs ""): tidy it without calling it a change in meaning.
    return { table, id: row.id, from: row.state, to, reason: 'cleared' };
  }
  const reason = isNoState(row.state) ? (resolved ? 'filled' : 'cleared') : 'renamed';
  return { table, id: row.id, from: row.state, to, reason };
}

const isProblem = (item: StateChange | StateProblem): item is StateProblem => !('reason' in item);

/** Reads every worker profile, company and job, and works out what to change. Changes nothing. */
export async function planStateCleanup(): Promise<StateCleanupPlan> {
  const select = { state: true, city: true, pincode: true } as const;
  const [workers, companies, jobs] = await Promise.all([
    prisma.workerProfile.findMany({ select: { userId: true, ...select } }),
    prisma.company.findMany({ select: { id: true, ...select } }),
    prisma.job.findMany({ select: { id: true, ...select } }),
  ]);

  const rows: [PlaceTable, PlaceRow][] = [
    ...workers.map(({ userId, ...row }): [PlaceTable, PlaceRow] => ['worker', { id: userId, ...row }]),
    ...companies.map((row): [PlaceTable, PlaceRow] => ['company', row]),
    ...jobs.map((row): [PlaceTable, PlaceRow] => ['job', row]),
  ];

  const plan: StateCleanupPlan = {
    checked: { worker: workers.length, company: companies.length, job: jobs.length },
    changes: [],
    problems: [],
  };
  for (const [table, row] of rows) {
    const item = planRow(table, row);
    if (!item) continue;
    if (isProblem(item)) plan.problems.push(item);
    else plan.changes.push(item);
  }
  return plan;
}

/** Saves the planned changes in one transaction: all of them or none. */
export async function applyStateCleanup(changes: StateChange[]): Promise<number> {
  // One update per table and new value, so thousands of rows are a handful of queries.
  const groups = new Map<string, { table: PlaceTable; to: string | null; ids: string[] }>();
  for (const change of changes) {
    const key = `${change.table}|${change.to ?? '\u0000'}`;
    const group = groups.get(key) ?? { table: change.table, to: change.to, ids: [] };
    group.ids.push(change.id);
    groups.set(key, group);
  }

  const updates = [...groups.values()].map(({ table, to, ids }) => {
    if (table === 'worker')
      return prisma.workerProfile.updateMany({ where: { userId: { in: ids } }, data: { state: to } });
    if (table === 'company')
      return prisma.company.updateMany({ where: { id: { in: ids } }, data: { state: to } });
    return prisma.job.updateMany({ where: { id: { in: ids } }, data: { state: to ?? '' } });
  });
  const results = await prisma.$transaction(updates);
  return results.reduce((sum, result) => sum + result.count, 0);
}

/** CSV with one line per change or problem, for checking by hand. */
export function cleanupReportCsv(plan: StateCleanupPlan): string {
  // Typed text starting with = + - @ would run as a formula in Excel, so it gets a leading '.
  const cell = (value: string | null | undefined) => {
    const text = value ?? '';
    return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
  };
  const line = (type: string, table: PlaceTable, id: string, values: (string | null)[]) =>
    [type, table, id, ...values.map(cell)].join(',');
  return [
    'type,table,id,saved_state,new_state,city,pincode',
    ...plan.changes.map((c) => line(c.reason, c.table, c.id, [c.from, c.to, null, null])),
    ...plan.problems.map((p) => line('needs_a_person', p.table, p.id, [p.state, null, p.city, p.pincode])),
    '',
  ].join('\n');
}
