import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';

/**
 * Sends email through Resend (https://resend.com), when RESEND_API_KEY is set.
 *
 * Without a key:
 * - tests: the email goes to `testOutbox`, so tests can read the code;
 * - your computer: the email is written to the server log (the code is in the subject);
 * - online: sending is refused with a clear message (see `canSendEmail`).
 */
export interface Email {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/** Emails "sent" during tests, newest last. */
export const testOutbox: Email[] = [];

export const canSendEmail = () => Boolean(env.RESEND_API_KEY) || !env.isProduction;

export const emailOff = () =>
  new AppError(503, 'EMAIL_OFF', 'Email codes are not available yet. Please try again later.');

const sendFailed = () =>
  new AppError(502, 'EMAIL_FAILED', 'We could not send the email. Please try again in a minute.');

export async function sendEmail(email: Email): Promise<void> {
  if (!env.RESEND_API_KEY) {
    if (env.isTest) return void testOutbox.push(email);
    if (!env.isProduction) return void logger.info({ to: email.to }, `Email not sent (no RESEND_API_KEY): ${email.subject}`);
    throw emailOff();
  }

  let res: Response;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [email.to], subject: email.subject, html: email.html, text: email.text }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    logger.error({ err: error }, 'Resend could not be reached');
    throw sendFailed();
  }
  if (!res.ok) {
    // e.g. 403 when the sender domain is not verified yet, 429 when the daily limit is used up.
    logger.error({ status: res.status, body: (await res.text()).slice(0, 500) }, 'Resend refused the email');
    throw sendFailed();
  }
}
