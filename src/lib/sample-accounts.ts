/**
 * Sample accounts: the made-up people and companies loaded for building and presenting
 * (prisma/seed.ts and prisma/demo-bulk.ts). Their emails look real, so they are marked with a
 * placeholder Google id that no screen shows. Because of it:
 * - Google sign-in never links to them (the id never matches a real Google account), and
 * - no email is ever sent to them (no sign-up confirmation, no reset code),
 * so whoever really owns such an address can never get into the account.
 */
export const SAMPLE_PREFIX = 'sample:';
/** The large presentation set only, so it can be removed on its own. */
export const BULK_PREFIX = `${SAMPLE_PREFIX}bulk:`;

export const isSampleAccount = (user: { googleId?: string | null }) =>
  !!user.googleId?.startsWith(SAMPLE_PREFIX);
