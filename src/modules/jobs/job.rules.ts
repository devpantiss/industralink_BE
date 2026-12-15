import type { Company } from '../../generated/prisma/client.js';
import { todayInIndia } from '../../lib/dates.js';
import { AppError, forbidden, invalid } from '../../lib/errors.js';
import { findFeeWording } from '../../lib/money-words.js';

/** The job as it will be after the change: only the fields the rules look at. */
export interface JobRuleState {
  status: string;
  payMin: number | null;
  payMax: number | null;
  state: string;
  jobType: string;
  walkIn: unknown;
  deadline: Date | null;
  allowCalls: boolean;
  hrPhone: string | null;
  // The free text, where wording that asks workers for money could be.
  title: string;
  siteName: string | null;
  address: string | null;
  workHours: string | null;
  contractLength: string | null;
  callHours: string | null;
  responsibilities: string[];
  requirements: string[];
}

/** The walk-in details as saved (see WalkInInput); only the free-text parts. */
type WalkInText = Partial<Record<'address' | 'bring' | 'contactPerson', string>>;

/**
 * Rules that need more than one field. `checkDeadline` is on when the job is being
 * published or its last date is changed (an old active job may already be past its date).
 * A live job must not ask workers for money (also checked when a live job is edited).
 */
export function checkJobRules(job: JobRuleState, checkDeadline: boolean) {
  if (job.payMin !== null && job.payMax !== null && job.payMin > job.payMax) {
    throw invalid('Minimum pay must not be more than maximum pay.');
  }
  if (job.allowCalls && !job.hrPhone) {
    throw invalid('Add the HR number to let shortlisted workers call.');
  }
  if (job.status !== 'active') return;

  if (job.payMin === null && job.payMax === null) throw invalid('Add a pay range before publishing.');
  if (!job.state) throw invalid('Add the state of the work site before publishing.');
  if (job.jobType === 'walk_in' && !job.walkIn) {
    throw invalid('Add the walk-in date, time and address before publishing.');
  }
  if (checkDeadline && job.deadline && job.deadline < todayInIndia()) {
    throw invalid('The last date to apply has already passed. Pick a later date.');
  }
  ensureNoFeeWording(job);
}

/** Workers must never pay to get a job, so a job that asks for money can't be live. */
function ensureNoFeeWording(job: JobRuleState) {
  const walkIn = (job.walkIn ?? {}) as WalkInText;
  const found = findFeeWording([
    job.title,
    job.siteName,
    job.address,
    job.workHours,
    job.contractLength,
    job.callHours,
    ...job.responsibilities,
    ...job.requirements,
    walkIn.address,
    walkIn.bring,
    walkIn.contactPerson,
  ]);
  if (found.length) {
    const words = found.map((word) => `"${word}"`).join(', ');
    throw new AppError(
      422,
      'ASKS_FOR_MONEY',
      `Workers must never pay to get a job. Remove this wording to publish: ${words}.`,
    );
  }
}

/** Only admin-approved, non-blocked companies can show jobs to workers. */
export function ensureCanPublish(company: Pick<Company, 'verification' | 'status'>) {
  if (company.status === 'blocked') {
    throw forbidden('This company account is blocked, so it cannot publish jobs.', 'BLOCKED');
  }
  if (company.verification !== 'approved') {
    throw forbidden(
      'You can publish jobs after your company is verified. Save it as a draft for now.',
      'NOT_VERIFIED',
    );
  }
}
