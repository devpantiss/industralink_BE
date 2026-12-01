import type { Application, Invite, User, WorkerProfile } from '../../generated/prisma/client.js';
import { optionalFileUrl } from '../files/storage.js';

export type TalentRecord = WorkerProfile & {
  user: Pick<User, 'name'>;
  invites: Pick<Invite, 'jobId'>[];
  applications: Pick<Application, 'jobId'>[];
};

const orUndefined = <T>(value: T | null) => value ?? undefined;

/**
 * A worker in Find workers (matches `TalentProfile` in the dashboard types).
 * Every field is picked by hand: phone, email, address, birth date, gender and documents
 * stay private until the worker applies.
 */
export function toTalentDto(worker: TalentRecord) {
  return {
    userId: worker.userId,
    name: worker.user.name,
    trade: orUndefined(worker.trade),
    customTrade: orUndefined(worker.customTrade),
    experience: orUndefined(worker.experience),
    qualifications: worker.qualifications,
    licences: worker.licences,
    skills: worker.skills,
    location:
      worker.city || worker.state ? { city: worker.city ?? '', state: worker.state ?? '' } : undefined,
    willingToRelocate: worker.willingToRelocate,
    expectedPay: orUndefined(worker.expectedPay),
    availability: worker.availability,
    languages: worker.languages,
    safetyTrainingHours: orUndefined(worker.safetyTrainingHours),
    photoUrl: optionalFileUrl(worker.photoKey, 24 * 60),
    invitedTo: worker.invites.map((invite) => invite.jobId),
    appliedTo: worker.applications.map((application) => application.jobId),
  };
}
