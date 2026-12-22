/**
 * Fixes the state saved on worker profiles, companies and jobs (plan step M1.7).
 *
 *   npm run states:clean            dry run: shows what would change, changes nothing
 *   npm run states:clean -- --apply saves the changes (take a database backup first)
 *
 * Writes every change and every row it could not match to state-cleanup-<time>.csv,
 * so the unmatched ones can be fixed by hand. Running it again changes nothing.
 *
 * Then the districts (plan M7.1): Odisha rows get their district from the town when certain.
 * In a dry run this looks at the states as saved now, so run it again after --apply.
 */
import 'dotenv/config';
import { writeFileSync } from 'node:fs';
import { prisma } from '../src/db/prisma.js';
import {
  applyStateCleanup,
  cleanupReportCsv,
  planStateCleanup,
  type StateChange,
} from '../src/modules/maintenance/state-cleanup.js';
import { applyDistrictFill, planDistrictFill } from '../src/modules/maintenance/district-fill.js';

const apply = process.argv.includes('--apply');

/** "Odisha ← orissa (12)": the most common changes first. */
function summary(changes: StateChange[]) {
  const counts = new Map<string, number>();
  for (const c of changes) {
    const key = `${c.table.padEnd(7)} ${JSON.stringify(c.from)} → ${JSON.stringify(c.to)} (${c.reason})`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => `  ${String(count).padStart(5)}  ${key}`);
}

try {
  const host = new URL(process.env.DATABASE_URL ?? 'postgres://unknown').host;
  console.warn(`Database: ${host}`);
  console.warn(apply ? 'Mode: APPLY (saves changes)\n' : 'Mode: dry run (changes nothing)\n');

  const plan = await planStateCleanup();
  const { worker, company, job } = plan.checked;
  console.warn(`Checked ${worker} worker profiles, ${company} companies, ${job} jobs.`);
  console.warn(`To change: ${plan.changes.length}. Need a person: ${plan.problems.length}.\n`);
  if (plan.changes.length) console.warn(['Changes:', ...summary(plan.changes)].join('\n'), '\n');
  for (const p of plan.problems) {
    console.warn(
      `  needs a person: ${p.table} ${p.id} state=${JSON.stringify(p.state)} city=${JSON.stringify(p.city)}`,
    );
  }

  if (plan.changes.length || plan.problems.length) {
    const file = `state-cleanup-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
    writeFileSync(file, cleanupReportCsv(plan));
    console.warn(`\nFull list: ${file}`);
  }

  if (!apply) {
    if (plan.changes.length) console.warn('\nNothing was saved. Take a backup, then run again with --apply.');
  } else if (plan.changes.length) {
    const saved = await applyStateCleanup(plan.changes);
    console.warn(`\nSaved ${saved} rows.`);
  } else {
    console.warn('\nNothing to save.');
  }

  // Districts, after the states are right.
  const districts = await planDistrictFill();
  const filled = districts.filter((d) => d.to).length;
  console.warn(
    `\nDistricts: ${filled} to fill from the town, ${districts.length - filled} to clear (not in Odisha).`,
  );
  for (const d of districts.slice(0, 20)) {
    console.warn(
      `  ${d.table.padEnd(6)} ${JSON.stringify(d.city)}: ${JSON.stringify(d.from)} → ${JSON.stringify(d.to)}`,
    );
  }
  if (districts.length > 20) console.warn(`  … and ${districts.length - 20} more`);
  if (apply && districts.length) console.warn(`Saved ${await applyDistrictFill(districts)} districts.`);
} finally {
  await prisma.$disconnect();
}
