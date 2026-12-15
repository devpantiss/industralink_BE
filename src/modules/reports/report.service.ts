import { prisma } from '../../db/prisma.js';
import { findChat } from '../messages/chat-access.js';
import { chatsChanged } from '../messages/chat-events.js';
import type { Prisma, ReportStatus, User } from '../../generated/prisma/client.js';
import { AppError, conflict, notFound } from '../../lib/errors.js';
import { recordAudit } from '../admin/audit.service.js';
import { removeJobWith } from '../admin/admin-jobs.service.js';
import { viewableJobWhere } from '../jobs/job.queries.js';
import { type NewNotification, notify, pushNotifications } from '../notifications/notification.service.js';
import type { ReportJobInput, ResolveReportInput } from './report.schemas.js';

/** Used when the admin removes a reported job without writing a reason. */
const DEFAULT_REMOVE_REASON = 'Reported by workers and checked by our team';

/** How many of the newest messages a chat report keeps for the admin. */
const CHAT_COPY_SIZE = 20;

/** One message in a chat report's copy (matches `ReportedChatLine` in the apps). */
export interface ChatCopyLine {
  from: 'worker' | 'employer';
  name: string;
  text: string;
  at: string;
}

/** Every admin gets a bell notification and a push. */
async function tellAdmins(title: string, body: string) {
  const admins = await prisma.user.findMany({
    where: { role: 'admin', status: 'active', deletedAt: null },
    select: { id: true },
  });
  await notify(admins.map((admin) => ({ userId: admin.id, title, body, link: '/admin/reports' })));
}

/** A worker reports a fake or unsafe job. Every admin is told. */
export async function reportJob(workerId: string, jobId: string, input: ReportJobInput) {
  const job = await prisma.job.findFirst({
    where: { id: jobId, ...viewableJobWhere },
    include: { company: { select: { name: true } } },
  });
  if (!job) throw notFound("This job was removed or doesn't exist.");

  const already = await prisma.jobReport.count({ where: { jobId, reporterId: workerId, status: 'open' } });
  if (already) throw conflict('You already reported this job. Our team is checking it.', 'ALREADY_REPORTED');

  await prisma.jobReport.create({
    data: { jobId, reporterId: workerId, reason: input.reason, details: input.details ?? null },
  });
  await tellAdmins('Job reported', `${job.title} (${job.company.name}) was reported.`);
}

/**
 * A worker reports a chat (for example, HR asked for money). Admins can't open chats,
 * so the report keeps a copy of the last messages; only admins can read it. Every admin is told.
 */
export async function reportChat(worker: User, applicationId: string, input: ReportJobInput) {
  const { chat } = await findChat(worker, applicationId);

  const already = await prisma.jobReport.count({
    where: { applicationId, reporterId: worker.id, status: 'open' },
  });
  if (already) throw conflict('You already reported this chat. Our team is checking it.', 'ALREADY_REPORTED');

  const [application, newest] = await Promise.all([
    prisma.application.findUniqueOrThrow({ where: { id: applicationId }, select: { jobId: true } }),
    prisma.message.findMany({
      where: { applicationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: CHAT_COPY_SIZE,
      select: { senderRole: true, text: true, createdAt: true, sender: { select: { name: true } } },
    }),
  ]);
  const chatCopy: ChatCopyLine[] = newest.reverse().map((message) => ({
    from: message.senderRole === 'worker' ? 'worker' : 'employer',
    name: message.sender.name,
    text: message.text,
    at: message.createdAt.toISOString(),
  }));

  await prisma.jobReport.create({
    data: {
      jobId: application.jobId,
      applicationId,
      chatCopy: chatCopy as unknown as Prisma.InputJsonValue,
      reporterId: worker.id,
      reason: input.reason,
      details: input.details ?? null,
    },
  });
  const { job } = chat.application;
  await tellAdmins('Chat reported', `A worker reported a chat about ${job.title} (${job.company.name}).`);
}

/** Admin → Reports (matches `AdminReportRow`): newest first. */
export async function listReports(status: ReportStatus | 'all') {
  const reports = await prisma.jobReport.findMany({
    where: status === 'all' ? {} : { status },
    include: {
      job: { select: { title: true, status: true, company: { select: { name: true } } } },
      reporter: { select: { name: true } },
      resolvedBy: { select: { name: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 300,
  });

  // How many times each job was reported (all statuses), to spot repeated problems.
  const perJob = await prisma.jobReport.groupBy({
    by: ['jobId'],
    where: { jobId: { in: [...new Set(reports.map((report) => report.jobId))] } },
    _count: { _all: true },
  });
  const countFor = new Map(perJob.map((row) => [row.jobId, row._count._all]));

  return reports.map((report) => ({
    id: report.id,
    jobId: report.jobId,
    jobTitle: report.job.title,
    companyName: report.job.company.name,
    reporterName: report.reporter?.name ?? 'Deleted user',
    reason: report.reason,
    details: report.details ?? undefined,
    at: report.createdAt.toISOString(),
    status: report.status,
    resolvedAt: report.resolvedAt?.toISOString(),
    resolvedBy: report.resolvedBy?.name,
    jobStatus: report.job.status,
    reportsForJob: countFor.get(report.jobId) ?? 1,
    // Chat reports: the copy of the last messages, oldest first.
    chat: (report.chatCopy as ChatCopyLine[] | null) ?? undefined,
  }));
}

/**
 * Admin decides on a report. "remove_job" takes the job down and closes every open
 * report for it; "dismiss" closes only this report.
 */
export async function resolveReport(adminId: string, reportId: string, input: ResolveReportInput) {
  const removed = await prisma.$transaction(async (tx) => {
    const report = await tx.jobReport.findUnique({
      where: { id: reportId },
      include: { job: { select: { removedByAdmin: true } } },
    });
    if (!report) throw notFound('Report not found.');
    if (report.status !== 'open') throw new AppError(409, 'ALREADY_DONE', 'This report was already handled.');

    const resolved = { resolvedById: adminId, resolvedAt: new Date(), resolvedNote: input.note ?? null };

    if (input.action === 'remove_job') {
      // Another report may already have taken the job down.
      const notices: NewNotification[] = report.job.removedByAdmin
        ? []
        : await removeJobWith(tx, adminId, report.jobId, input.note ?? DEFAULT_REMOVE_REASON);
      await tx.jobReport.updateMany({
        where: { jobId: report.jobId, status: 'open' },
        data: { status: 'job_removed', ...resolved },
      });
      return { jobId: report.jobId, notices };
    }

    await tx.jobReport.update({ where: { id: report.id }, data: { status: 'dismissed', ...resolved } });
    await recordAudit(
      {
        actorId: adminId,
        action: 'report.dismiss',
        targetType: 'job',
        targetId: report.jobId,
        ...(input.note && { details: { note: input.note } }),
      },
      tx,
    );
    return null;
  });
  if (removed) {
    pushNotifications(removed.notices);
    // Chats about a removed job become read-only.
    chatsChanged({ jobId: removed.jobId });
  }
}
