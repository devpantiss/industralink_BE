import { prisma } from '../../db/prisma.js';
import { Prisma, type JobStatus } from '../../generated/prisma/client.js';
import { conflict, forbidden, invalid, notFound } from '../../lib/errors.js';
import { fillState } from '../../lib/states.js';
import { resolveDistrict } from '../../lib/districts.js';
import { toJobDto } from './job.mapper.js';
import { applicantCounts } from './job.queries.js';
import { checkJobRules, ensureCanPublish, type JobRuleState } from './job.rules.js';
import type { CreateJobInput, UpdateJobInput } from './job.schemas.js';

const toDate = (date: string | null) => (date ? new Date(date) : null);

/** Form fields -> database columns. Fields that were not sent stay undefined (= unchanged). */
function toJobData<T extends UpdateJobInput>(input: T, saved?: SavedPlace | null) {
  const { location, walkIn, deadline, ...fields } = input;
  return {
    ...fields,
    ...(location && {
      city: location.city,
      state: location.state,
      district: resolveDistrict({
        state: location.state,
        district: location.district,
        city: location.city,
        saved,
      }),
    }),
    ...(walkIn !== undefined && { walkIn: walkIn ?? Prisma.DbNull }),
    ...(deadline !== undefined && { deadline: toDate(deadline) }),
  };
}

type SavedPlace = { city: string | null; state: string | null; district: string | null };

/**
 * A job sent with a city but no state gets the state of that city, or of its pincode, when certain:
 * "Rourkela" gives Odisha. `savedPincode` is used when the pincode is not part of this change.
 */
function withState<T extends UpdateJobInput>(input: T, savedPincode: string | null): T {
  if (!input.location || input.location.state) return input;
  const pincode = input.pincode === undefined ? savedPincode : input.pincode;
  const state = fillState(null, input.location.city, pincode) ?? '';
  return { ...input, location: { ...input.location, state } };
}

type RuleFields = Omit<JobRuleState, 'status'>;

/** A new job before anything is filled in (same defaults as the database). */
const NEW_JOB: RuleFields = {
  payMin: null,
  payMax: null,
  state: '',
  jobType: 'full_time',
  walkIn: null,
  deadline: null,
  allowCalls: false,
  hrPhone: null,
  title: '',
  siteName: null,
  address: null,
  workHours: null,
  contractLength: null,
  callHours: null,
  responsibilities: [],
  requirements: [],
};

/** A field that was not sent keeps its current value; null means "cleared". */
const changed = <T>(value: T | undefined, current: T) => (value === undefined ? current : value);

/** The job as it will be after the changes, for checkJobRules. */
function afterChanges(current: RuleFields, status: string, changes: UpdateJobInput): JobRuleState {
  return {
    status,
    payMin: changed(changes.payMin, current.payMin),
    payMax: changed(changes.payMax, current.payMax),
    state: changed(changes.location?.state, current.state),
    jobType: changed(changes.jobType, current.jobType),
    walkIn: changed(changes.walkIn, current.walkIn),
    deadline: changes.deadline === undefined ? current.deadline : toDate(changes.deadline),
    allowCalls: changed(changes.allowCalls, current.allowCalls),
    hrPhone: changed(changes.hrPhone, current.hrPhone),
    title: changed(changes.title, current.title),
    siteName: changed(changes.siteName, current.siteName),
    address: changed(changes.address, current.address),
    workHours: changed(changes.workHours, current.workHours),
    contractLength: changed(changes.contractLength, current.contractLength),
    callHours: changed(changes.callHours, current.callHours),
    responsibilities: changed(changes.responsibilities, current.responsibilities),
    requirements: changed(changes.requirements, current.requirements),
  };
}

async function findOwnJob(companyId: string, jobId: string) {
  const job = await prisma.job.findFirst({ where: { id: jobId, companyId }, include: { company: true } });
  if (!job) throw notFound('Job not found.');
  return job;
}

async function jobResponse(jobId: string) {
  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { company: true } });
  const counts = await applicantCounts([job.id]);
  return toJobDto(job, counts(job.id));
}

export async function listEmployerJobs(companyId: string, status?: JobStatus) {
  const jobs = await prisma.job.findMany({
    where: { companyId, status },
    include: { company: true },
    orderBy: [{ postedAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }],
  });
  const counts = await applicantCounts(jobs.map((job) => job.id));
  return jobs.map((job) => toJobDto(job, counts(job.id)));
}

export async function getEmployerJob(companyId: string, jobId: string) {
  const job = await findOwnJob(companyId, jobId);
  const counts = await applicantCounts([job.id]);
  return toJobDto(job, counts(job.id));
}

export async function createJob(companyId: string, userId: string, form: CreateJobInput) {
  const input = withState(form, null);
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) throw notFound('Company not found.');

  const status = input.status ?? 'draft';
  if (status === 'closed') throw invalid('A new job can be a draft or published.');
  if (status === 'active') ensureCanPublish(company);

  checkJobRules(afterChanges(NEW_JOB, status, input), true);

  const job = await prisma.job.create({
    data: {
      ...toJobData(input),
      // Repeated from toJobData so TypeScript knows a new job always has a city and state.
      city: input.location.city,
      state: input.location.state,
      companyId,
      createdById: userId,
      status,
      postedAt: status === 'active' ? new Date() : null,
    },
  });
  return jobResponse(job.id);
}

export async function updateJob(companyId: string, jobId: string, form: UpdateJobInput) {
  const job = await findOwnJob(companyId, jobId);
  const changes = withState(form, job.pincode);
  const nextStatus = changes.status ?? job.status;
  const publishing = nextStatus === 'active' && job.status !== 'active';

  if (publishing && job.removedByAdmin) {
    throw forbidden('This job was removed by IndustriaLink and cannot be published again.', 'REMOVED');
  }
  if (publishing) ensureCanPublish(job.company);

  if (nextStatus === 'draft' && job.status !== 'draft') {
    const applicants = await prisma.application.count({ where: { jobId } });
    if (applicants > 0) {
      throw conflict(
        'This job has applicants, so it cannot go back to draft. Close it instead.',
        'HAS_APPLICANTS',
      );
    }
  }

  checkJobRules(afterChanges(job, nextStatus, changes), publishing || changes.deadline !== undefined);

  await prisma.job.update({
    where: { id: job.id },
    data: { ...toJobData(changes, job), ...(publishing && !job.postedAt && { postedAt: new Date() }) },
  });
  return jobResponse(job.id);
}

/** Only jobs nobody applied to can be deleted; others are closed instead. */
export async function deleteJob(companyId: string, jobId: string) {
  const job = await findOwnJob(companyId, jobId);
  const applicants = await prisma.application.count({ where: { jobId: job.id } });
  if (applicants > 0) {
    throw conflict("This job has applicants, so it can't be deleted. Close it instead.", 'HAS_APPLICANTS');
  }
  await prisma.job.delete({ where: { id: job.id } });
}
