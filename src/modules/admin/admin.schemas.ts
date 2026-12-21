import { z } from 'zod';
import { SECTORS, TRADES } from '../../lib/catalog.js';
import { blankToUndefined, optionalText, queryFlag } from '../../lib/validation.js';

// ── Company verification ──

export const listVerificationsSchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected']).default('pending'),
});

export const decideVerificationSchema = z
  .object({
    decision: z.enum(['approve', 'reject'], 'Choose approve or reject.'),
    reason: z.string().trim().max(500).optional(),
  })
  .refine((body) => body.decision === 'approve' || !!body.reason, {
    message: 'Please give a reason for rejecting.',
    path: ['reason'],
  });

export type DecideVerificationInput = z.infer<typeof decideVerificationSchema>;

// ── Jobs ──

export const adminJobListSchema = z.object({
  q: z.preprocess(blankToUndefined, z.string().trim().max(100).optional()),
  status: z.preprocess(blankToUndefined, z.enum(['active', 'closed']).optional()),
});

export const removeJobSchema = z.object({
  reason: z
    .string('Please give a reason for removing this job.')
    .trim()
    .min(3, 'Please give a reason for removing this job.')
    .max(500),
});

// ── Users ──

export const userStatusSchema = z.object({
  status: z.enum(['active', 'blocked'], 'Choose active or blocked.'),
  /** Why the admin blocked them. Saved in the activity log only. */
  reason: optionalText(300),
});

export const userListSchema = z.object({
  role: z.preprocess(blankToUndefined, z.enum(['worker', 'employer']).default('worker')),
  q: z.preprocess(blankToUndefined, z.string().trim().max(80).optional()),
  status: z.preprocess(blankToUndefined, z.enum(['active', 'pending', 'blocked']).optional()),
});

export type UserListInput = z.infer<typeof userListSchema>;

// ── Platform settings ──

export const platformSettingsSchema = z.object({
  autoApproveCompanies: z.boolean().optional(),
  messagingEnabled: z.boolean().optional(),
  talentSearchEnabled: z.boolean().optional(),
});

// ── Map stats ──

const statsDate = z.preprocess(blankToUndefined, z.iso.date('Use a date like 2026-12-01.').optional());

/** Filters for the India map and the state panel. Dates are days in India time, both included. */
export const geoStatsSchema = z
  .object({
    from: statsDate,
    to: statsDate,
    trade: z.preprocess(blankToUndefined, z.enum(TRADES, 'Choose a trade from the list.').optional()),
    sector: z.preprocess(blankToUndefined, z.enum(SECTORS, 'Choose an industry from the list.').optional()),
    /** open = jobs open now (default); all = every job ever published. */
    jobs: z.preprocess(blankToUndefined, z.enum(['open', 'all'], 'Choose open or all.').default('open')),
    /** Skip the 5-minute cache, for the Refresh button. */
    refresh: queryFlag,
  })
  .refine((f) => !f.from || !f.to || f.from <= f.to, {
    message: 'The start date must be on or before the end date.',
    path: ['from'],
  });

export type GeoStatsFilters = z.infer<typeof geoStatsSchema>;
