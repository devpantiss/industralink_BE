import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import type { User } from '../../generated/prisma/client.js';
import { AppError, invalid } from '../../lib/errors.js';
import { codeEmail, type CodePurpose } from '../email/code-email.js';
import { sendEmail } from '../email/email.service.js';
import { isSampleAccount } from '../../lib/sample-accounts.js';

/**
 * 6-digit email codes for workers and HR: confirm the email after sign-up, and reset a
 * forgotten password. Only a hash is stored. The newest code is the only one that works.
 */
export const CODE_MINUTES = 10;
export const RESEND_SECONDS = 60;
const MAX_TRIES = 5;
const MAX_PER_HOUR = 5;

const hashCode = (userId: string, purpose: CodePurpose, code: string) =>
  createHmac('sha256', env.JWT_SECRET).update(`email-code:${purpose}:${userId}:${code}`).digest('hex');

const expired = () => invalid('This code has expired. Ask for a new code.', 'CODE_EXPIRED');
const locked = () => invalid('Too many wrong tries. Ask for a new code.', 'CODE_LOCKED');

/** Makes a new code and emails it. Returns how long to wait before another can be sent. */
export async function sendEmailCode(user: User, purpose: CodePurpose): Promise<{ resendInSeconds: number }> {
  if (!user.email) throw invalid('This account has no email address.', 'NO_EMAIL');
  // Made-up accounts with real-looking emails: never write to whoever owns the address.
  if (isSampleAccount(user)) throw invalid('This account can’t receive emails.', 'NO_EMAIL');

  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const recent = await prisma.emailCode.findMany({
    where: { userId: user.id, purpose, createdAt: { gte: hourAgo } },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  const wait = recent[0]
    ? Math.ceil(RESEND_SECONDS - (Date.now() - recent[0].createdAt.getTime()) / 1000)
    : 0;
  if (wait > 0) {
    throw new AppError(429, 'WAIT_TO_RESEND', `Please wait ${wait} seconds before asking for a new code.`);
  }
  if (recent.length >= MAX_PER_HOUR) {
    throw new AppError(429, 'TOO_MANY_CODES', 'You asked for many codes. Please wait an hour and try again.');
  }

  const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
  const row = await prisma.emailCode.create({
    data: {
      userId: user.id,
      purpose,
      email: user.email,
      codeHash: hashCode(user.id, purpose, code),
      // This server's clock, the same one the "wait a minute" check uses (not the database's).
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + CODE_MINUTES * 60 * 1000),
    },
  });
  try {
    await sendEmail(
      codeEmail({
        to: user.email,
        name: user.name,
        code,
        purpose,
        minutes: CODE_MINUTES,
        forWorker: user.role === 'worker',
      }),
    );
  } catch (error) {
    // Not sent, so it must not count against the wait or the hourly limit.
    await prisma.emailCode.delete({ where: { id: row.id } });
    throw error;
  }
  return { resendInSeconds: RESEND_SECONDS };
}

/** Checks the code and uses it up. Throws a clear message when it is wrong or too old. */
export async function useEmailCode(user: User, purpose: CodePurpose, code: string): Promise<void> {
  const row = await prisma.emailCode.findFirst({
    where: { userId: user.id, purpose },
    orderBy: { createdAt: 'desc' },
  });
  // Only the newest code counts, it must be unused and fresh, and for the current email.
  if (!row || row.usedAt || row.expiresAt < new Date() || row.email !== user.email) throw expired();
  if (row.attempts >= MAX_TRIES) throw locked();

  const given = Buffer.from(hashCode(user.id, purpose, code));
  const right = given.length === row.codeHash.length && timingSafeEqual(given, Buffer.from(row.codeHash));
  if (!right) {
    const counted = await prisma.emailCode.updateMany({
      where: { id: row.id, attempts: { lt: MAX_TRIES } },
      data: { attempts: { increment: 1 } },
    });
    const left = MAX_TRIES - row.attempts - 1;
    if (!counted.count || left <= 0) throw locked();
    throw invalid(`This code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.`, 'WRONG_CODE');
  }

  // Use it once only, even if two requests arrive together.
  const used = await prisma.emailCode.updateMany({
    where: { id: row.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (!used.count) throw expired();
}
