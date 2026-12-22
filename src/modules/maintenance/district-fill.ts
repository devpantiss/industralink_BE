import { prisma } from '../../db/prisma.js';
import { DISTRICT_STATE, districtOfCity } from '../../lib/districts.js';

/**
 * Fills the district on old Odisha worker profiles and jobs from their town (plan step M7.1):
 * "Rourkela" → Sundargarh. Rows whose town gives no certain district stay empty and show as
 * "Unknown district" on the map. A district on a row outside Odisha is cleared.
 * Run after the state cleanup, so states are already proper names. Safe to run again.
 */

export interface DistrictChange {
  table: 'worker' | 'job';
  id: string;
  city: string | null;
  from: string | null;
  to: string | null;
}

export async function planDistrictFill(): Promise<DistrictChange[]> {
  const select = { city: true, state: true, district: true } as const;
  const [workers, jobs] = await Promise.all([
    prisma.workerProfile.findMany({
      where: {
        OR: [
          { state: DISTRICT_STATE, district: null },
          { state: { not: DISTRICT_STATE }, district: { not: null } },
          { state: null, district: { not: null } },
        ],
      },
      select: { userId: true, ...select },
    }),
    prisma.job.findMany({
      where: {
        OR: [
          { state: DISTRICT_STATE, district: null },
          { state: { not: DISTRICT_STATE }, district: { not: null } },
        ],
      },
      select: { id: true, ...select },
    }),
  ]);
  const plan = (
    table: DistrictChange['table'],
    id: string,
    row: { city: string | null; state: string | null; district: string | null },
  ) => {
    const to = row.state === DISTRICT_STATE ? (districtOfCity(row.city) ?? null) : null;
    return to === row.district ? null : { table, id, city: row.city, from: row.district, to };
  };
  return [
    ...workers.map(({ userId, ...row }) => plan('worker', userId, row)),
    ...jobs.map(({ id, ...row }) => plan('job', id, row)),
  ].filter((c): c is DistrictChange => c !== null);
}

/** Saves the changes in one transaction, grouped by new value. Returns the rows changed. */
export async function applyDistrictFill(changes: DistrictChange[]): Promise<number> {
  const groups = new Map<string, { table: DistrictChange['table']; to: string | null; ids: string[] }>();
  for (const c of changes) {
    const key = `${c.table}|${c.to ?? ''}`;
    const group = groups.get(key) ?? { table: c.table, to: c.to, ids: [] };
    group.ids.push(c.id);
    groups.set(key, group);
  }
  const results = await prisma.$transaction(
    [...groups.values()].map((g) =>
      g.table === 'worker'
        ? prisma.workerProfile.updateMany({ where: { userId: { in: g.ids } }, data: { district: g.to } })
        : prisma.job.updateMany({ where: { id: { in: g.ids } }, data: { district: g.to } }),
    ),
  );
  return results.reduce((sum, r) => sum + r.count, 0);
}
