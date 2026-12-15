/**
 * Runs the daily tasks once (close expired jobs, delete old logins and codes).
 * Online, Vercel Cron does this every night. Usage: npm run daily
 */
import 'dotenv/config';
import { prisma } from '../src/db/prisma.js';
import { runDailyTasks } from '../src/modules/maintenance/daily-tasks.js';

try {
  await runDailyTasks(); // logs what it did
} finally {
  await prisma.$disconnect();
}
