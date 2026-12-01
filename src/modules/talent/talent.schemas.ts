import { z } from 'zod';
import { EXPERIENCE, TRADES } from '../../lib/catalog.js';
import { blankToUndefined, queryFlag } from '../../lib/validation.js';

/** GET /employer/talent (the Find workers page). */
export const talentSearchSchema = z.object({
  q: z.preprocess(blankToUndefined, z.string().trim().max(100).optional()),
  trade: z.preprocess(blankToUndefined, z.enum(TRADES).optional()),
  experience: z.preprocess(blankToUndefined, z.enum(EXPERIENCE).optional()),
  city: z.preprocess(blankToUndefined, z.string().trim().max(80).optional()),
  /** With a city: also show workers elsewhere who are ready to move. */
  relocate: queryFlag,
});

export type TalentSearchInput = z.infer<typeof talentSearchSchema>;

/** POST /employer/talent/:workerId/invite */
export const inviteSchema = z.object({ jobId: z.uuid('Choose a job.') });
