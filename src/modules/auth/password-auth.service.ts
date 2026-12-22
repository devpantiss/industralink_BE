import type { User } from '../../generated/prisma/client.js';
import { AppError, conflict, invalid, unauthorized } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { burnPasswordCheck, hashPassword, verifyPassword } from '../../lib/password.js';
import { prisma } from '../../db/prisma.js';
import { createEmployerAccount, createWorkerAccount, findUserByEmail } from '../users/user.service.js';
import { canSendEmail, emailOff } from '../email/email.service.js';
import { toUserDto } from '../users/user.mapper.js';
import type {
  ChangePasswordInput,
  ForgotPasswordInput,
  LoginInput,
  ResetPasswordInput,
  SignupEmployerInput,
  SignupWorkerInput,
} from './auth.schemas.js';
import { assertRoleTab } from './role-tab.js';
import { isSampleAccount } from '../../lib/sample-accounts.js';
import { RESEND_SECONDS, sendEmailCode, useEmailCode } from './email-code.service.js';
import { revokeAllSessions, revokeOtherSessions, startSession, type SessionMeta } from './session.service.js';

/** The same answer for an unknown email and a wrong password, so emails can't be tested. */
const wrongLogin = () => unauthorized('Wrong email or password.', 'INVALID_CREDENTIALS');

/**
 * After a sign-up, a 6-digit code is emailed to confirm the email. If that email fails, the
 * account still works: `emailCodeSent: false` tells the app to offer "Send code" later.
 */
async function startSignedUp(user: User, meta: SessionMeta) {
  const auth = await startSession(user, meta);
  const emailCodeSent = await sendEmailCode(user, 'verify_email').then(
    () => true,
    (error) => {
      logger.warn({ err: error, userId: user.id }, 'Sign-up email code was not sent');
      return false;
    },
  );
  return { ...auth, emailCodeSent };
}

/** Worker sign-up with name, mobile number, email and password. */
export async function signupWorker({ name, phone, email, password }: SignupWorkerInput, meta: SessionMeta) {
  const user = await createWorkerAccount({ name, phone, email, passwordHash: await hashPassword(password) });
  return startSignedUp(user, meta);
}

// ── Confirm the email (workers and HR) ──

const alreadyConfirmed = () => conflict('Your email is already confirmed.', 'ALREADY_VERIFIED');

export async function sendConfirmEmailCode(user: User) {
  if (user.emailVerifiedAt) throw alreadyConfirmed();
  return sendEmailCode(user, 'verify_email');
}

export async function confirmEmail(user: User, code: string) {
  if (user.emailVerifiedAt) return toUserDto(user);
  await useEmailCode(user, 'verify_email', code);
  return toUserDto(
    await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } }),
  );
}

// ── Forgot password (workers and HR) ──

/**
 * Workers and HR (also HR whose company still waits for approval). Admins ask another admin.
 * Blocked and deleted accounts get no code.
 */
const canReset = (user: User | null): user is User =>
  !!user &&
  (user.role === 'worker' || user.role === 'employer') &&
  user.status !== 'blocked' &&
  !user.deletedAt &&
  !isSampleAccount(user);

/**
 * Emails a reset code. The answer is the same whether or not the email has an account,
 * so nobody can use this page to find out who is registered.
 */
export async function forgotPassword({ email }: ForgotPasswordInput) {
  if (!canSendEmail()) throw emailOff();
  const user = await findUserByEmail(email);
  if (canReset(user)) {
    try {
      await sendEmailCode(user, 'reset_password');
    } catch (error) {
      // Too soon, too many, or the email service failed: answer the same way, but keep a note.
      if (!(error instanceof AppError)) throw error;
      logger.warn({ code: error.code, userId: user.id }, 'Password reset code was not sent');
    }
  }
  return { ok: true, resendInSeconds: RESEND_SECONDS };
}

/**
 * New password with the emailed code. Every device is logged out, then this one is logged in.
 * The code also proves the email is theirs, so the email counts as confirmed.
 */
export async function resetPassword({ email, code, password }: ResetPasswordInput, meta: SessionMeta) {
  const user = await findUserByEmail(email);
  if (!canReset(user)) throw invalid('This code has expired. Ask for a new code.', 'CODE_EXPIRED');
  await useEmailCode(user, 'reset_password', code);

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(password), emailVerifiedAt: user.emailVerifiedAt ?? new Date() },
  });
  await revokeAllSessions(user.id);
  return startSession(updated, meta);
}

/** HR sign-up: the company is created too and waits for approval. */
export async function signupEmployer(
  { name, email, password, companyName }: SignupEmployerInput,
  meta: SessionMeta,
) {
  const user = await createEmployerAccount({
    name,
    email,
    companyName,
    passwordHash: await hashPassword(password),
  });
  return startSignedUp(user, meta);
}

/** Email + password login for every role. */
export async function loginWithPassword({ email, password, role }: LoginInput, meta: SessionMeta) {
  const user = await findUserByEmail(email);
  if (!user) {
    await burnPasswordCheck(password);
    throw wrongLogin();
  }
  if (!user.passwordHash) {
    throw unauthorized('This account uses Google. Tap “Sign in with Google”.', 'USE_GOOGLE');
  }
  if (!(await verifyPassword(password, user.passwordHash))) throw wrongLogin();

  // Only after the password is right, so the tab hint doesn't tell strangers what an email is.
  assertRoleTab(user, role);
  return startSession(user, meta);
}

/**
 * Change the password, or set a first one on an account made with Google.
 * Changing it logs out every other device; this one stays logged in. Setting a first one only
 * adds a second way to log in, so no device is logged out.
 */
export async function changePassword(user: User, sessionId: string, { current, next }: ChangePasswordInput) {
  if (user.passwordHash && !(current && (await verifyPassword(current, user.passwordHash)))) {
    throw invalid('Your current password is not right.', 'WRONG_PASSWORD');
  }
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(next) } });
  if (user.passwordHash) await revokeOtherSessions(user.id, sessionId);
}
