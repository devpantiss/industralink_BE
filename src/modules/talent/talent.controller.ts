import type { Request, Response } from 'express';
import { parseId } from '../../lib/validation.js';
import { currentUser } from '../../middleware/auth.js';
import { inviteSchema, talentSearchSchema } from './talent.schemas.js';
import * as talent from './talent.service.js';

export async function search(req: Request, res: Response) {
  res.json(await talent.searchTalent(currentUser(req), talentSearchSchema.parse(req.query)));
}

export async function invite(req: Request, res: Response) {
  const { jobId } = inviteSchema.parse(req.body ?? {});
  await talent.inviteWorker(currentUser(req), parseId(req.params.workerId, 'Worker'), jobId);
  res.json({ ok: true });
}
