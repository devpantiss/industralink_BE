import { placeKey } from './place-key.js';

/**
 * Districts (plan steps M7.1–M7.2). Only Odisha for now; other states come later, so a
 * district is only kept when the state is Odisha.
 * The names match the dashboard map file (my-notes/map-data/odisha-districts.topo.json).
 */
export const DISTRICT_STATE = 'Odisha';

/** The 30 Odisha districts, as saved and drawn, each with its other spellings. */
const ODISHA: Record<string, string[]> = {
  Angul: ['Anugul'],
  Balangir: ['Bolangir', 'Bolanagir'],
  Balasore: ['Baleshwar', 'Baleswar'],
  Bargarh: ['Baragarh'],
  Bhadrak: [],
  Boudh: ['Baudh', 'Bauda', 'Baudha'],
  Cuttack: ['Kataka'],
  Deogarh: ['Debagarh', 'Devgarh'],
  Dhenkanal: [],
  Gajapati: [],
  Ganjam: [],
  Jagatsinghpur: ['Jagatsinghapur'],
  Jajpur: ['Jajapur', 'Jaipur Road'],
  Jharsuguda: [],
  Kalahandi: [],
  Kandhamal: ['Phulbani'],
  Kendrapara: ['Kendrapada'],
  Keonjhar: ['Kendujhar'],
  Khordha: ['Khurda', 'Khurdha'],
  Koraput: [],
  Malkangiri: [],
  Mayurbhanj: [],
  Nabarangpur: ['Nawarangpur', 'Nabarangapur', 'Nowrangpur'],
  Nayagarh: [],
  Nuapada: [],
  Puri: [],
  Rayagada: [],
  Sambalpur: [],
  Sonepur: ['Subarnapur', 'Sonapur'],
  Sundargarh: [],
};

export const ODISHA_DISTRICTS = Object.keys(ODISHA);

/**
 * Towns whose district is certain, so a worker who typed only "Rourkela" still lands in
 * Sundargarh. District head towns are included (Baripada → Mayurbhanj).
 */
const TOWNS: Record<string, string[]> = {
  Angul: ['Talcher', 'Nalco Nagar', 'Banarpal'],
  Balangir: ['Titlagarh', 'Patnagarh'],
  Balasore: ['Jaleswar', 'Soro'],
  Bargarh: ['Padampur'],
  Cuttack: ['Choudwar', 'Athagarh'],
  Dhenkanal: ['Kamakhyanagar'],
  Gajapati: ['Paralakhemundi', 'Parlakhemundi'],
  Ganjam: ['Berhampur', 'Brahmapur', 'Chhatrapur', 'Gopalpur', 'Aska', 'Hinjilicut'],
  Jagatsinghpur: ['Paradip', 'Paradeep'],
  Jajpur: ['Kalinganagar', 'Duburi', 'Vyasanagar'],
  Jharsuguda: ['Brajrajnagar', 'Belpahar'],
  Kalahandi: ['Bhawanipatna', 'Lanjigarh', 'Dharamgarh'],
  Keonjhar: ['Barbil', 'Joda', 'Anandapur'],
  Khordha: ['Bhubaneswar', 'Bhubaneshwar', 'Jatni', 'Balugaon'],
  Koraput: ['Damanjodi', 'Sunabeda', 'Jeypore'],
  Mayurbhanj: ['Baripada', 'Rairangpur'],
  Rayagada: ['Gunupur'],
  Sambalpur: ['Burla', 'Hirakud', 'Rengali'],
  Sundargarh: ['Rourkela', 'Rajgangpur', 'Bonai'],
};

const byKey = new Map<string, string>();
for (const [district, others] of Object.entries(ODISHA)) {
  for (const name of [district, ...others]) byKey.set(placeKey(name), district);
}
const townKey = new Map<string, string>();
for (const [district, towns] of Object.entries(TOWNS)) {
  for (const town of towns) townKey.set(placeKey(town), district);
}

/** "Baleshwar" or "balasore " → "Balasore"; anything else → undefined. */
export function findDistrict(text: string | null | undefined): string | undefined {
  if (!text) return undefined;
  const key = placeKey(text.replace(/\bdistrict\b|\bdist\.?/gi, ''));
  return key ? byKey.get(key) : undefined;
}

/** The district of a town or district typed as the city: "Rourkela" → "Sundargarh". */
export function districtOfCity(city: string | null | undefined): string | undefined {
  if (!city) return undefined;
  const key = placeKey(city);
  return key ? (byKey.get(key) ?? townKey.get(key)) : undefined;
}

/**
 * The district to save with a place:
 * - a state other than Odisha (or none) → null, districts are Odisha-only for now
 * - a district chosen → that district
 * - `district` left out (older apps don't send it) → the saved one if the town did not change,
 *   otherwise the district of the town when certain
 * - cleared (null) → the district of the town when certain, else null
 */
export function resolveDistrict({
  state,
  district,
  city,
  saved,
}: {
  state: string | null | undefined;
  /** Already checked by `districtText`: a district name, null (cleared) or undefined (not sent). */
  district: string | null | undefined;
  city: string | null | undefined;
  saved?: { city: string | null; district: string | null; state: string | null } | null;
}): string | null {
  if (state !== DISTRICT_STATE) return null;
  if (district) return district;
  if (
    district === undefined &&
    saved?.district &&
    saved.state === DISTRICT_STATE &&
    placeKey(saved.city ?? '') === placeKey(city ?? '')
  ) {
    return saved.district;
  }
  return districtOfCity(city) ?? null;
}
