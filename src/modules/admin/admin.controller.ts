import type { Request, Response } from 'express';
import { notFound } from '../../lib/errors.js';
import { stateFromName } from '../../lib/states.js';
import { parseId } from '../../lib/validation.js';
import { currentUser } from '../../middleware/auth.js';
import { setUserStatus } from '../users/user.service.js';
import { toUserDto } from '../users/user.mapper.js';
import { recordAudit } from './audit.service.js';
import * as adminJobs from './admin-jobs.service.js';
import * as adminUsers from './admin-users.service.js';
import {
  getDistrictStats,
  getFlowStats,
  getGeoStats,
  getStateStats,
  getTownStats,
} from './geo-stats.service.js';
import { getImpactStats } from './impact-stats.service.js';
import { getTradeDetail, getTradeOverview, isTrade } from './trade-stats.service.js';
import { listActivity } from './activity-log.service.js';
import * as platform from './platform-settings.service.js';
import {
  adminJobListSchema,
  decideVerificationSchema,
  geoStatsSchema,
  listVerificationsSchema,
  platformSettingsSchema,
  removeJobSchema,
  userListSchema,
  userStatusSchema,
} from './admin.schemas.js';
import * as verifications from './verification.service.js';

export async function listVerifications(req: Request, res: Response) {
  const { status } = listVerificationsSchema.parse(req.query);
  res.json(await verifications.listCompanyVerifications(status));
}

export async function decideVerification(req: Request, res: Response) {
  // Only companies are verified (workers' documents are not).
  if (req.params.kind !== 'company') throw notFound();
  const input = decideVerificationSchema.parse(req.body ?? {});
  await verifications.decideCompany(currentUser(req).id, parseId(req.params.id, 'Company'), input);
  res.json({ ok: true });
}

export async function listJobs(req: Request, res: Response) {
  res.json(await adminJobs.listJobsForAdmin(adminJobListSchema.parse(req.query)));
}

export async function removeJob(req: Request, res: Response) {
  const { reason } = removeJobSchema.parse(req.body ?? {});
  await adminJobs.removeJob(currentUser(req).id, parseId(req.params.id, 'Job'), reason);
  res.json({ ok: true });
}

/** Block or unblock a worker or employer. Blocking logs them out everywhere. */
export async function setStatus(req: Request, res: Response) {
  const { status, reason } = userStatusSchema.parse(req.body ?? {});
  const admin = currentUser(req);
  const user = await setUserStatus(parseId(req.params.id, 'User'), status);
  await recordAudit({
    actorId: admin.id,
    action: status === 'blocked' ? 'user.block' : 'user.unblock',
    targetType: 'user',
    targetId: user.id,
    ...(reason && { details: { reason } }),
  });
  res.json(toUserDto(user));
}

export async function listUsers(req: Request, res: Response) {
  res.json(await adminUsers.listUsers(userListSchema.parse(req.query)));
}

export async function userImpact(req: Request, res: Response) {
  res.json(await adminUsers.userImpact(parseId(req.params.id, 'User')));
}

export async function activityLog(_req: Request, res: Response) {
  res.json(await listActivity());
}

export async function getSettings(_req: Request, res: Response) {
  res.json(await platform.getPlatformSettings());
}

export async function updateSettings(req: Request, res: Response) {
  const changes = platformSettingsSchema.parse(req.body ?? {});
  res.json(await platform.updatePlatformSettings(currentUser(req).id, changes));
}

/** India map: every state with its numbers, the unknown place and the totals. */
export async function geoStats(req: Request, res: Response) {
  res.json(await getGeoStats(geoStatsSchema.parse(req.query)));
}

/** Odisha by district (plan M7). */
export async function districtStats(req: Request, res: Response) {
  res.json(await getDistrictStats(geoStatsSchema.parse(req.query)));
}

/** Workers and jobs per town, for the town bubbles. */
export async function townStats(req: Request, res: Response) {
  res.json(await getTownStats(geoStatsSchema.parse(req.query)));
}

/** Where hired workers came from: home state → work state (plan M8). */
export async function flowStats(req: Request, res: Response) {
  res.json(await getFlowStats(geoStatsSchema.parse(req.query)));
}

/** Impact numbers (SDG 8, 5, 10) for the same filters as the map. */
export async function impactStats(req: Request, res: Response) {
  res.json(await getImpactStats(geoStatsSchema.parse(req.query)));
}

/** Side panel for one state. The name may be written as in the list or by an old name ("Orissa"). */
export async function stateStats(req: Request, res: Response) {
  const filters = geoStatsSchema.parse(req.query);
  const state = stateFromName(String(req.params.state ?? ''));
  if (!state) throw notFound('State not found.');
  res.json(await getStateStats(filters, state));
}

/** GET /admin/stats/trades: every trade side by side (the trade filter is ignored). */
export async function tradeOverview(req: Request, res: Response) {
  res.json(await getTradeOverview(geoStatsSchema.parse(req.query)));
}

/** GET /admin/stats/trades/:trade: one trade in full. */
export async function tradeDetail(req: Request, res: Response) {
  const filters = geoStatsSchema.parse(req.query);
  const trade = String(req.params.trade);
  if (!isTrade(trade)) throw notFound('Trade not found.');
  res.json(await getTradeDetail(filters, trade));
}
