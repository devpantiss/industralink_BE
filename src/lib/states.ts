import { placeKey } from './place-key.js';
import { stateOfCity, stateOfCityKey } from './state-cities.js';
import { stateOfPincode } from './state-pincodes.js';

/**
 * The 28 states and 8 union territories of India, and how to recognise them when typed.
 *
 * `name` is what the database saves and every screen shows. It must match:
 * - dashboard `src/lib/places.ts` (STATES) and mobile `src/lib/labels.ts` (INDIA_STATES)
 * - the map file (my-notes/map-data/india-states.topo.json)
 * To rename a state, change all of them together.
 */
interface StateEntry {
  name: string;
  /** Short codes (ISO and vehicle codes). Matched only as the whole text: "OD", "U.P.", "J&K". */
  codes: string[];
  /** Other ways people write it: old names, short forms, Hindi, Odia. */
  aliases: string[];
}

const STATE_DATA = [
  { name: 'Odisha', codes: ['OD', 'OR'], aliases: ['Orissa', 'ओडिशा', 'ओड़िशा', 'उड़ीसा', 'ଓଡ଼ିଶା'] },
  { name: 'Andhra Pradesh', codes: ['AP'], aliases: ['Andhra', 'आंध्र प्रदेश', 'ଆନ୍ଧ୍ରପ୍ରଦେଶ'] },
  { name: 'Arunachal Pradesh', codes: ['AR'], aliases: ['Arunachal', 'अरुणाचल प्रदेश'] },
  { name: 'Assam', codes: ['AS'], aliases: ['Asom', 'असम'] },
  { name: 'Bihar', codes: ['BR'], aliases: ['बिहार', 'ବିହାର'] },
  { name: 'Chhattisgarh', codes: ['CG', 'CT'], aliases: ['Chattisgarh', 'छत्तीसगढ़', 'ଛତିଶଗଡ଼'] },
  { name: 'Goa', codes: ['GA'], aliases: ['गोवा'] },
  { name: 'Gujarat', codes: ['GJ'], aliases: ['Gujrat', 'गुजरात'] },
  { name: 'Haryana', codes: ['HR'], aliases: ['हरियाणा'] },
  { name: 'Himachal Pradesh', codes: ['HP'], aliases: ['Himachal', 'हिमाचल प्रदेश'] },
  { name: 'Jharkhand', codes: ['JH'], aliases: ['झारखंड', 'झारखण्ड', 'ଝାଡ଼ଖଣ୍ଡ'] },
  { name: 'Karnataka', codes: ['KA'], aliases: ['कर्नाटक'] },
  { name: 'Kerala', codes: ['KL'], aliases: ['Keralam', 'केरल', 'केरला'] },
  { name: 'Madhya Pradesh', codes: ['MP'], aliases: ['मध्य प्रदेश'] },
  { name: 'Maharashtra', codes: ['MH'], aliases: ['महाराष्ट्र'] },
  { name: 'Manipur', codes: ['MN'], aliases: ['मणिपुर'] },
  { name: 'Meghalaya', codes: ['ML'], aliases: ['मेघालय'] },
  { name: 'Mizoram', codes: ['MZ'], aliases: ['मिज़ोरम'] },
  { name: 'Nagaland', codes: ['NL'], aliases: ['नागालैंड', 'नगालैंड'] },
  { name: 'Punjab', codes: ['PB'], aliases: ['पंजाब'] },
  { name: 'Rajasthan', codes: ['RJ'], aliases: ['राजस्थान'] },
  { name: 'Sikkim', codes: ['SK'], aliases: ['सिक्किम'] },
  { name: 'Tamil Nadu', codes: ['TN'], aliases: ['तमिलनाडु'] },
  { name: 'Telangana', codes: ['TG', 'TS'], aliases: ['Telengana', 'तेलंगाना'] },
  { name: 'Tripura', codes: ['TR'], aliases: ['त्रिपुरा'] },
  { name: 'Uttar Pradesh', codes: ['UP'], aliases: ['उत्तर प्रदेश'] },
  { name: 'Uttarakhand', codes: ['UK', 'UA'], aliases: ['Uttaranchal', 'Uttrakhand', 'उत्तराखंड', 'उत्तराखण्ड'] },
  { name: 'West Bengal', codes: ['WB'], aliases: ['Bengal', 'Paschim Banga', 'पश्चिम बंगाल', 'ପଶ୍ଚିମବଙ୍ଗ'] },
  {
    name: 'Andaman and Nicobar Islands',
    codes: ['AN'],
    aliases: [
      'Andaman and Nicobar',
      'Andaman',
      'Nicobar',
      'A&N Islands',
      'अंडमान और निकोबार',
      'अंडमान निकोबार',
    ],
  },
  { name: 'Chandigarh', codes: ['CH'], aliases: ['चंडीगढ़'] },
  {
    name: 'Dadra and Nagar Haveli and Daman and Diu',
    codes: ['DH', 'DN', 'DD', 'DNH', 'DNHDD'],
    aliases: [
      'Dadra and Nagar Haveli',
      'Daman and Diu',
      'Dadra',
      'Nagar Haveli',
      'Daman',
      'Diu',
      'दादरा और नगर हवेली और दमन और दीव',
      'दादरा और नगर हवेली',
      'दमन और दीव',
    ],
  },
  {
    name: 'Delhi',
    codes: ['DL'],
    aliases: ['New Delhi', 'Delhi NCR', 'National Capital Territory of Delhi', 'दिल्ली', 'नई दिल्ली'],
  },
  {
    name: 'Jammu and Kashmir',
    codes: ['JK', 'JNK'],
    aliases: ['Kashmir', 'जम्मू और कश्मीर', 'जम्मू-कश्मीर'],
  },
  { name: 'Ladakh', codes: ['LA'], aliases: ['लद्दाख'] },
  { name: 'Lakshadweep', codes: ['LD'], aliases: ['Laccadive Islands', 'लक्षद्वीप'] },
  { name: 'Puducherry', codes: ['PY'], aliases: ['Pondicherry', 'Pondy', 'पुडुचेरी', 'पांडिचेरी'] },
] as const satisfies readonly StateEntry[];

export type StateName = (typeof STATE_DATA)[number]['name'];

/** Every state and UT name, in the order the apps show them (Odisha first). */
export const STATE_NAMES: readonly StateName[] = STATE_DATA.map((state) => state.name);

/** Letters only, for codes: "U.P." and "u p" give "up". */
const codeKey = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '');

const byCode = new Map<string, StateName>();
const byAlias = new Map<string, StateName>();
for (const state of STATE_DATA) {
  for (const code of state.codes) byCode.set(codeKey(code), state.name);
  for (const alias of [state.name, ...state.aliases]) byAlias.set(placeKey(alias), state.name);
}

/** For tests: every name/alias key and its state. */
export const aliasEntries = () => [...byAlias];

/** Words that mean "no state given". The phone app has an "Other" chip. */
const NO_STATE = new Set([
  '',
  'other',
  'others',
  'na',
  'nil',
  'none',
  'notapplicable',
  'notknown',
  'unknown',
]);

/** True when the text names no state: empty, "Other", "N/A", "-". */
export function isNoState(text: string | null | undefined): boolean {
  return !text || NO_STATE.has(placeKey(text));
}

/** The state written exactly by its name, an old name or in Hindi/Odia. No codes, cities or typos (for search). */
export function stateFromName(text: string): StateName | undefined {
  const key = placeKey(text);
  return key ? byAlias.get(key) : undefined;
}

/**
 * Optimal string alignment distance: the number of missing, extra, wrong or swapped letters.
 * Stops early and returns max + 1 once the distance is above `max`.
 */
export function typoDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= a.length; i++) {
    let rowBest = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, rows[i - 2]![j - 2]! + 1);
      }
      rows[i]![j] = value;
      rowBest = Math.min(rowBest, value);
    }
    if (rowBest > max) return max + 1;
  }
  return rows[a.length]![b.length]!;
}

/** Typos forgiven for a word of this length. Short words must be exact ("Goa", "Diu"). */
export const allowedTypos = (key: string) => (key.length >= 9 ? 2 : key.length >= 5 ? 1 : 0);

/** A misspelt English name ("Odissa", "Chhatisgarh"), only when exactly one state is closest. */
function stateFromTypo(key: string): StateName | undefined {
  if (!/^[a-z]+$/.test(key)) return undefined;
  let bestDistance = Infinity;
  let best = new Set<StateName>();
  for (const [alias, state] of byAlias) {
    if (!/^[a-z]+$/.test(alias)) continue;
    const max = Math.min(allowedTypos(key), allowedTypos(alias));
    if (max === 0) continue;
    const distance = typoDistance(key, alias, max);
    if (distance > max || distance > bestDistance) continue;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = new Set();
    }
    best.add(state);
  }
  return best.size === 1 ? [...best][0] : undefined;
}

/** One piece of text: a code, a name, a known city, or a small typo, in that order. */
function matchOne(text: string): StateName | undefined {
  if (/^[a-z.&\s]+$/i.test(text)) {
    const code = byCode.get(codeKey(text));
    if (code) return code;
  }
  const key = placeKey(text);
  if (!key) return undefined;
  return byAlias.get(key) ?? stateOfCityKey(key) ?? stateFromTypo(key);
}

/**
 * The state named in free text, or undefined when it is not clear.
 * Understands codes ("OD"), old names ("Orissa"), Hindi and Odia, small typos ("Odissa"),
 * "City, State" text, and a known city typed instead of the state ("Bhubaneswar").
 * Never guesses: when the text could be two states, the answer is undefined.
 */
export function findState(text: string | null | undefined): StateName | undefined {
  if (!text || isNoState(text)) return undefined;
  const trimmed = text.trim();
  const whole = matchOne(trimmed);
  if (whole) return whole;

  // "Angul, Odisha, India" or "Odisha - 759122": the parts that name a place must agree.
  // "Bhubaneswar, Maharashtra" names two states, so it gives no answer.
  const parts = trimmed.split(/[,;/|()\n]+|\s-\s|\d+/).map((part) => part.trim());
  if (parts.length < 2) return undefined;
  const found = new Set(parts.filter((part) => !isNoState(part)).map(matchOne));
  found.delete(undefined);
  return found.size === 1 ? [...found][0] : undefined;
}

/**
 * When no state was given, the state of a known city, then of the pincode; else null.
 * "Rourkela" gives Odisha; a town we don't know with pincode 751001 also gives Odisha.
 */
export function fillState(
  state: StateName | null | undefined,
  city: string | null | undefined,
  pincode: string | null | undefined,
): StateName | null {
  return state ?? stateOfCity(city) ?? stateOfPincode(pincode) ?? null;
}

/**
 * The state for a saved place with free text (the cleanup script):
 * a recognised state, or from the city/pincode when the state is empty or "Other".
 * `undefined` = the text names no state we know; a person must look at it.
 */
export function resolveState(place: {
  state: string | null | undefined;
  city?: string | null;
  pincode?: string | null;
}): StateName | null | undefined {
  if (!isNoState(place.state)) return findState(place.state);
  return fillState(null, place.city, place.pincode);
}
