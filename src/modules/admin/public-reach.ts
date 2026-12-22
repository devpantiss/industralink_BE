/**
 * GET /api/v1/public/reach (no login): the landing site's counter and mini map (plan M9).
 *
 * Only totals per state: no names, companies, trades, towns or dates. Every number is
 * rounded down ("1,200+"), and a state with 1–4 of something says "<5" instead, so nobody
 * can be picked out. Kept for 1 hour, so an admin's Refresh never changes the public page.
 * Real numbers only: the demo set lives in the dashboard and never reaches here.
 */
import cors from 'cors';
import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../../config/env.js';
import { TtlCache } from '../../lib/ttl-cache.js';
import { getGeoStats } from './geo-stats.service.js';

const SMALL = 5;
const HOUR_MS = 60 * 60 * 1000;

/** Rounded down so small daily changes don't show: 7 → 7, 47 → 45, 312 → 310, 1,234 → 1,200, 12,345 → 12,000. */
export function roundDown(n: number): number {
  if (n < 20) return n;
  const step = n < 100 ? 5 : n < 1000 ? 10 : n < 10_000 ? 100 : 1000;
  return Math.floor(n / step) * step;
}

/** A public count: 0, "<5", or a rounded number. */
export const publicCount = (n: number): number | '<5' => (n > 0 && n < SMALL ? '<5' : roundDown(n));

export async function buildPublicReach() {
  // Open jobs now, all time, no filters: the same counting as the admin map.
  const geo = await getGeoStats({ jobs: 'open', refresh: false });
  const states = geo.states
    .filter((r) => r.workers + r.jobs > 0)
    .map((r) => ({ state: r.state, workers: publicCount(r.workers), jobs: publicCount(r.jobs) }));
  const t = geo.totals;
  return {
    version: 1 as const,
    asOf: geo.asOf,
    totals: {
      workers: publicCount(t.workers),
      openJobs: publicCount(t.jobs),
      openings: publicCount(t.openings),
      peopleHired: publicCount(t.peopleHired),
      /** States and union territories with at least one worker or open job. */
      states: states.length,
    },
    states,
  };
}

export type PublicReach = Awaited<ReturnType<typeof buildPublicReach>>;

const cache = new TtlCache<PublicReach>(HOUR_MS, 1);

async function reach(_req: Request, res: Response) {
  res.set('Cache-Control', 'public, max-age=3600');
  res.json(await cache.get('reach', buildPublicReach));
}

/** A public page may be hit often; 30 a minute per address is plenty for a browser. */
const reachLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => env.isTest,
  message: { message: 'Too many requests. Please wait a minute and try again.', code: 'TOO_MANY_REQUESTS' },
});

/** Only the landing site may read it from a browser (LANDING_ORIGINS, else CORS_ORIGINS). */
const landingOrigins = env.LANDING_ORIGINS.length > 0 ? env.LANDING_ORIGINS : env.CORS_ORIGINS;

/** Mounted at /api/v1/public/reach. */
export const publicReachRouter = Router();
publicReachRouter.use(cors({ origin: landingOrigins, methods: ['GET'] }));
publicReachRouter.get('/', reachLimiter, reach);
