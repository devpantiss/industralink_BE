import { Router } from 'express';
import { inviteLimiter } from '../../middleware/rate-limit.js';
import * as talent from './talent.controller.js';

/** Mounted at /api/v1/employer/talent (employers only). */
export const talentRouter = Router();
talentRouter.get('/', talent.search);
talentRouter.post('/:workerId/invite', inviteLimiter, talent.invite);
