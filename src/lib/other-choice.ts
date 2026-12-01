import { z } from 'zod';

/**
 * "Other" in a list (trade, industry): the person types the name.
 * Others read this text, so it must look like a name: starts with a letter or number (any
 * language), has a letter, no symbols like = or @, and no long numbers (phone numbers).
 * The apps have the same rule in their lib/typedName.ts.
 */
const NAME = /^(?=.*\p{L})(?!.*\p{N}{5})[\p{L}\p{N}](?:[\p{L}\p{M}\p{N} &/,.()'+-]|\u200c|\u200d)*$/u;

const clean = (value: unknown) =>
  typeof value === 'string' ? value.normalize('NFC').replace(/\s+/g, ' ').trim() || null : value;

/** The typed text. `message` is shown when it does not look like a name. */
export const typedName = (message: string) =>
  z
    .preprocess(
      clean,
      z
        .string()
        .min(2, 'Write at least 2 letters.')
        .max(50, 'Keep this under 50 characters.')
        .regex(NAME, message)
        .refine((text) => !/^others?$/i.test(text), message)
        .nullable(),
    )
    .optional();

/** A choice from the list, and the text typed when the choice is "other". */
export interface OtherChoice {
  choice?: string | null;
  text?: string | null;
}

/**
 * What to save, so the text exists only next to "other". Undefined = nothing to change.
 * `listed` finds the list item when the person typed one by hand; `needed` is thrown without text.
 */
export function resolveOther(
  input: OtherChoice,
  saved: { choice: string | null; text: string | null },
  listed: (text: string) => string | undefined,
  needed: () => Error,
): OtherChoice | undefined {
  if (input.choice === undefined && input.text === undefined) return undefined;

  const choice = input.choice === undefined ? saved.choice : input.choice;
  if (choice !== 'other') return { choice, text: null };

  if (input.text) {
    const item = listed(input.text);
    return item ? { choice: item, text: null } : { choice, text: input.text };
  }
  // Not sent: keep the saved text. Older records with a bare "other" can still save other fields.
  if (input.text === undefined && saved.choice === 'other') return { choice, text: saved.text };
  throw needed();
}
