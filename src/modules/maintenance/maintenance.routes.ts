import { timingSafeEqual } from 'node:crypto';
import { type Request, type Response, Router } from 'express';
import { env } from '../../config/env.js';
import { notFound } from '../../lib/errors.js';
import { runDailyTasks } from './daily-tasks.js';

/**
 * Mounted at /api/v1/internal. Only Vercel Cron calls these: it sends
 * "Authorization: Bearer <CRON_SECRET>". Without CRON_SECRET the routes don't exist.
 */
export const maintenanceRouter = Router();

function isCron(req: Request) {
  const sent = Buffer.from(req.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${env.CRON_SECRET}`);
  return env.CRON_SECRET !== null && sent.length === expected.length && timingSafeEqual(sent, expected);
}

maintenanceRouter.get('/daily', async (req: Request, res: Response) => {
  if (!isCron(req)) throw notFound();
  res.json(await runDailyTasks());
});
