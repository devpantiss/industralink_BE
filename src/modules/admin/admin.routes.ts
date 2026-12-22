import { Router } from 'express';
import * as admin from './admin.controller.js';

/** Mounted at /api/v1/admin/verifications (admins only, see routes.ts). */
export const verificationRouter = Router();

verificationRouter.get('/', admin.listVerifications);
verificationRouter.post('/:kind/:id', admin.decideVerification);

/** Mounted at /api/v1/admin/jobs (admins only). */
export const adminJobsRouter = Router();

adminJobsRouter.get('/', admin.listJobs);
adminJobsRouter.post('/:id/remove', admin.removeJob);

/** Mounted at /api/v1/admin/users (admins only). */
export const adminUsersRouter = Router();

adminUsersRouter.get('/', admin.listUsers);
adminUsersRouter.patch('/:id', admin.setStatus);

/** Mounted at /api/v1/admin/user-impact (admins only). */
export const userImpactRouter = Router();

userImpactRouter.get('/:id', admin.userImpact);

/** Mounted at /api/v1/admin (admins only): activity log and platform settings. */
export const adminPlatformRouter = Router();

adminPlatformRouter.get('/audit', admin.activityLog);
adminPlatformRouter.get('/settings', admin.getSettings);
adminPlatformRouter.patch('/settings', admin.updateSettings);

/** Mounted at /api/v1/admin/stats (admins only): numbers for the India map. */
export const adminStatsRouter = Router();

adminStatsRouter.get('/geo', admin.geoStats);
adminStatsRouter.get('/impact', admin.impactStats);
adminStatsRouter.get('/districts', admin.districtStats);
adminStatsRouter.get('/towns', admin.townStats);
adminStatsRouter.get('/flows', admin.flowStats);
adminStatsRouter.get('/geo/:state', admin.stateStats);
adminStatsRouter.get('/trades', admin.tradeOverview);
adminStatsRouter.get('/trades/:trade', admin.tradeDetail);
