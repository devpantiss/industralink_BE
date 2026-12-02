import { type Request, type Response, Router } from 'express';
import { AppError } from '../lib/errors.js';
import { currentUser } from '../middleware/auth.js';
import { createLiveToken } from './ably.js';

/** Mounted at /api/v1/live (workers and employers, see routes.ts). */
export const liveRouter = Router();

/** A token for live chat through Ably. 404 LIVE_OFF when Ably isn't set up (the apps then use /ws). */
liveRouter.get('/token', async (req: Request, res: Response) => {
  const token = await createLiveToken(currentUser(req));
  if (!token) throw new AppError(404, 'LIVE_OFF', 'Live updates through Ably are not set up.');
  res.set('Cache-Control', 'no-store').json(token);
});
