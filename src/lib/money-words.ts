/**
 * Workers must never pay to get a job. Two checks share this file:
 * - findFeeWording: job text that asks workers for money. Such a job can't be published.
 * - mentionsMoney: a chat message about payments. The worker sees a warning; nothing is blocked.
 */

/** Job wording that asks workers to pay. Kept narrow, because it blocks publishing. */
const FEE_PATTERNS: readonly RegExp[] = [
  /\b(registration|joining|processing|security|training|uniform|id card|kit|medical)\s+(fees?|deposits?)\b/gi,
  /\b(registration|joining|processing)\s+(charges?|amount)\b/gi,
  /\b(deposits?|advance fees?|caution money)\b/gi,
  /\bpay\s+(us|first|to join|before joining)\b/gi,
  /\bfees?\s+(required|applicable|payable|to be paid|must be paid)\b/gi,
  /(₹|\brs\.?|\binr)\s?\d[\d,]*\s*(for|as)\s+(registration|joining|deposit|training|uniform|processing)\b/gi,
];

/** "No registration fee" or "zero deposit" is the good kind of wording. */
const SAYS_NO = /\b(no|zero|nil|without|free of)\s+$/i;

/** The wording in these texts that asks workers for money, lowercased and without repeats. */
export function findFeeWording(texts: readonly (string | null | undefined)[]): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const pattern of FEE_PATTERNS) {
      for (const match of text.matchAll(pattern)) {
        const before = text.slice(Math.max(0, match.index - 12), match.index);
        if (!SAYS_NO.test(before)) found.add(match[0].trim().toLowerCase());
      }
    }
  }
  return [...found];
}

/** Payment words in a chat. Wider than the job check, because it only warns. */
const MONEY_IN_CHAT =
  /\b(fees?|deposits?|upi|g ?pay|google pay|phone ?pe|paytm|bhim|caution money|advance (payment|amount|money)|pay (us|me|first|now|to join|before joining)|(send|transfer) (the |some )?(money|amount)|(registration|joining|processing) (charges?|amount))\b/i;

export const mentionsMoney = (text: string): boolean => MONEY_IN_CHAT.test(text);
