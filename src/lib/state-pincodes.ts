import type { StateName } from './states.js';

/**
 * The state of a pincode, from its first 3 digits (the postal sorting district).
 * Used only when no state was given. Prefixes shared by two states are in SHARED and give
 * no answer, for example 160 (Chandigarh and Mohali, Punjab) and 605 (Puducherry and Tamil Nadu).
 */
const RANGES: [from: number, to: number, state: StateName][] = [
  [110, 110, 'Delhi'],
  [121, 136, 'Haryana'],
  [140, 160, 'Punjab'],
  [171, 177, 'Himachal Pradesh'],
  [180, 193, 'Jammu and Kashmir'],
  [194, 194, 'Ladakh'],
  [201, 285, 'Uttar Pradesh'],
  [248, 249, 'Uttarakhand'],
  [263, 263, 'Uttarakhand'],
  [301, 345, 'Rajasthan'],
  [360, 396, 'Gujarat'],
  [400, 445, 'Maharashtra'],
  [403, 403, 'Goa'],
  [450, 488, 'Madhya Pradesh'],
  [490, 497, 'Chhattisgarh'],
  [500, 509, 'Telangana'],
  [515, 535, 'Andhra Pradesh'],
  [560, 591, 'Karnataka'],
  [600, 643, 'Tamil Nadu'],
  [670, 695, 'Kerala'],
  [700, 743, 'West Bengal'],
  [737, 737, 'Sikkim'],
  [744, 744, 'Andaman and Nicobar Islands'],
  [751, 770, 'Odisha'],
  [781, 788, 'Assam'],
  [790, 792, 'Arunachal Pradesh'],
  [793, 794, 'Meghalaya'],
  [795, 795, 'Manipur'],
  [796, 796, 'Mizoram'],
  [797, 798, 'Nagaland'],
  [799, 799, 'Tripura'],
  [800, 812, 'Bihar'],
  [821, 821, 'Bihar'],
  [823, 824, 'Bihar'],
  [841, 855, 'Bihar'],
  [814, 816, 'Jharkhand'],
  [822, 822, 'Jharkhand'],
  [825, 835, 'Jharkhand'],
];

/** Prefixes used by two states or UTs. */
const SHARED = new Set([
  160, // Chandigarh / Punjab (Mohali)
  244, // Uttar Pradesh / Uttarakhand (Kashipur)
  246, // Uttar Pradesh (Bijnor) / Uttarakhand (Pauri)
  247, // Uttar Pradesh (Saharanpur) / Uttarakhand (Roorkee)
  262, // Uttar Pradesh / Uttarakhand (Pithoragarh)
  362, // Gujarat / Diu
  396, // Gujarat / Dadra and Nagar Haveli, Daman
  533, // Andhra Pradesh / Yanam (Puducherry)
  605, // Tamil Nadu / Puducherry
  607, // Tamil Nadu / Puducherry
  609, // Tamil Nadu / Karaikal (Puducherry)
  673, // Kerala / Mahe (Puducherry)
  682, // Kerala / Lakshadweep
  813, // Bihar / Jharkhand
]);

const byPrefix = new Map<number, StateName>();
for (const [from, to, state] of RANGES) {
  // Later ranges are the exceptions inside earlier ones (Goa inside Maharashtra), so they win.
  for (let prefix = from; prefix <= to; prefix++) byPrefix.set(prefix, state);
}
for (const prefix of SHARED) byPrefix.delete(prefix);

/** "751001" gives Odisha. Anything that is not a 6-digit Indian pincode, or a shared prefix, gives undefined. */
export function stateOfPincode(pincode: string | null | undefined): StateName | undefined {
  const digits = pincode?.replace(/\s/g, '');
  if (!digits || !/^[1-8]\d{5}$/.test(digits)) return undefined;
  return byPrefix.get(Number(digits.slice(0, 3)));
}
