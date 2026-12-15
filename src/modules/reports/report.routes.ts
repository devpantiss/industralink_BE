import { Router } from 'express';
import { requireRole } from '../../middleware/auth.js';
import * as reports from './report.controller.js';

/** Mounted at /api/v1/jobs next to the job search (workers only, see routes.ts). */
export const reportJobRouter = Router();
reportJobRouter.post('/:id/report', reports.reportJob);

/** Mounted at /api/v1/messages next to the chat (workers report a chat, see routes.ts). */
export const reportChatRouter = Router();
reportChatRouter.post('/:applicationId/report', requireRole('worker'), reports.reportChat);

/** Mounted at /api/v1/admin/reports (admins only). */
export const adminReportsRouter = Router();
adminReportsRouter.get('/', reports.list);
adminReportsRouter.post('/:id', reports.resolve);
