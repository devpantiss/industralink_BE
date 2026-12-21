/** Words that say "this is a state" but are not part of its name: "State of Odisha", "UT of Ladakh". */
const FILLER_WORDS = new Set([
  'state',
  'the',
  'of',
  'ut',
  'union',
  'territory',
  'nct',
  'india',
  'and',
  'राज्य',
  'और',
]);

/**
 * A place name reduced to what identifies it, for comparing typed text with our lists:
 * lower case, no accents, punctuation, digits, filler words or spaces.
 * "  Tamil-Nadu State ", "tamil nadu" and "TAMIL NADU, India" all give "tamilnadu".
 */
export function placeKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // accents on Latin letters: "Odishá"
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u093c\u0b3c\u200c\u200d]/g, '') // nukta and joiners, typed inconsistently: ड़ / ड
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{M}]+/gu, ' ')
    .split(' ')
    .filter((word) => word && !FILLER_WORDS.has(word))
    .join('');
}
