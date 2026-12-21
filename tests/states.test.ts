import { describe, expect, it } from 'vitest';
import { placeKey } from '../src/lib/place-key.js';
import { cityEntries, stateOfCity } from '../src/lib/state-cities.js';
import { stateOfPincode } from '../src/lib/state-pincodes.js';
import {
  STATE_NAMES,
  aliasEntries,
  allowedTypos,
  fillState,
  findState,
  isNoState,
  resolveState,
  stateFromName,
  typoDistance,
} from '../src/lib/states.js';

describe('the state list', () => {
  it('has the 28 states and 8 union territories, each once', () => {
    expect(STATE_NAMES).toHaveLength(36);
    expect(new Set(STATE_NAMES).size).toBe(36);
    expect(STATE_NAMES[0]).toBe('Odisha');
    expect(STATE_NAMES).toContain('Ladakh');
    expect(STATE_NAMES).toContain('Telangana');
    expect(STATE_NAMES).toContain('Dadra and Nagar Haveli and Daman and Diu');
    expect(STATE_NAMES).not.toContain('Daman and Diu');
  });

  it('matches the names in the map file and the apps', () => {
    // Same spelling as my-notes/map-data/india-states.topo.json and dashboard places.ts.
    expect([...STATE_NAMES].sort()).toEqual(
      [
        'Andaman and Nicobar Islands',
        'Andhra Pradesh',
        'Arunachal Pradesh',
        'Assam',
        'Bihar',
        'Chandigarh',
        'Chhattisgarh',
        'Dadra and Nagar Haveli and Daman and Diu',
        'Delhi',
        'Goa',
        'Gujarat',
        'Haryana',
        'Himachal Pradesh',
        'Jammu and Kashmir',
        'Jharkhand',
        'Karnataka',
        'Kerala',
        'Ladakh',
        'Lakshadweep',
        'Madhya Pradesh',
        'Maharashtra',
        'Manipur',
        'Meghalaya',
        'Mizoram',
        'Nagaland',
        'Odisha',
        'Puducherry',
        'Punjab',
        'Rajasthan',
        'Sikkim',
        'Tamil Nadu',
        'Telangana',
        'Tripura',
        'Uttar Pradesh',
        'Uttarakhand',
        'West Bengal',
      ].sort(),
    );
  });

  it('every saved name is recognised as itself', () => {
    for (const name of STATE_NAMES) expect(findState(name)).toBe(name);
  });

  it('no two states share a name, alias or city', () => {
    const owner = new Map<string, string>();
    for (const [key, state] of [...aliasEntries(), ...cityEntries()]) {
      expect(key, `empty key for ${state}`).not.toBe('');
      const before = owner.get(key);
      expect(before === undefined || before === state, `"${key}" is in ${before} and ${state}`).toBe(true);
      owner.set(key, state);
    }
  });

  it('a correctly written name is never "fixed" into another state', () => {
    const latin = aliasEntries().filter(([key]) => /^[a-z]+$/.test(key));
    for (const [a, stateA] of latin) {
      for (const [b, stateB] of latin) {
        if (stateA === stateB) continue;
        const max = Math.min(allowedTypos(a), allowedTypos(b));
        expect(typoDistance(a, b, max), `${a} vs ${b}`).toBeGreaterThan(max);
      }
    }
  });

  it('a typo between two states goes to the nearer one', () => {
    expect(findState('Madya Pradesh')).toBe('Madhya Pradesh');
    expect(findState('Andra Pradesh')).toBe('Andhra Pradesh');
  });
});

describe('placeKey', () => {
  it.each([
    ['  Tamil-Nadu State ', 'tamilnadu'],
    ['TAMIL NADU, India', 'tamilnadu'],
    ['State of Odisha', 'odisha'],
    ['UT of Ladakh', 'ladakh'],
    ['Jammu & Kashmir', 'jammukashmir'],
    ['Odishá', 'odisha'],
    ['ओड़िशा', 'ओडिशा'],
  ])('%s gives %s', (text, key) => {
    expect(placeKey(text)).toBe(key);
  });
});

describe('findState', () => {
  it.each([
    // Case, spaces and punctuation
    ['odisha', 'Odisha'],
    ['  ODISHA  ', 'Odisha'],
    ['Odisha.', 'Odisha'],
    ['tamil nadu', 'Tamil Nadu'],
    ['TamilNadu', 'Tamil Nadu'],
    ['Tamil-Nadu', 'Tamil Nadu'],
    ['westbengal', 'West Bengal'],
    // Extra words
    ['Odisha State', 'Odisha'],
    ['State of Odisha', 'Odisha'],
    ['Odisha, India', 'Odisha'],
    ['NCT of Delhi', 'Delhi'],
    ['UT of Ladakh', 'Ladakh'],
    // Old names and short forms
    ['Orissa', 'Odisha'],
    ['Uttaranchal', 'Uttarakhand'],
    ['Pondicherry', 'Puducherry'],
    ['New Delhi', 'Delhi'],
    ['Delhi NCR', 'Delhi'],
    ['Bengal', 'West Bengal'],
    ['Kashmir', 'Jammu and Kashmir'],
    // "&" and "and"
    ['Jammu & Kashmir', 'Jammu and Kashmir'],
    ['Jammu and Kashmir', 'Jammu and Kashmir'],
    ['Andaman & Nicobar', 'Andaman and Nicobar Islands'],
    ['A&N Islands', 'Andaman and Nicobar Islands'],
    // The UTs merged in 2020
    ['Daman and Diu', 'Dadra and Nagar Haveli and Daman and Diu'],
    ['Dadra & Nagar Haveli', 'Dadra and Nagar Haveli and Daman and Diu'],
    ['Diu', 'Dadra and Nagar Haveli and Daman and Diu'],
    // Codes, with or without dots
    ['OD', 'Odisha'],
    ['OR', 'Odisha'],
    ['od', 'Odisha'],
    ['U.P.', 'Uttar Pradesh'],
    ['MP', 'Madhya Pradesh'],
    ['TS', 'Telangana'],
    ['CG', 'Chhattisgarh'],
    ['J&K', 'Jammu and Kashmir'],
    ['W.B.', 'West Bengal'],
    // Hindi and Odia
    ['ओडिशा', 'Odisha'],
    ['उड़ीसा', 'Odisha'],
    ['ଓଡ଼ିଶା', 'Odisha'],
    ['ଓଡିଶା', 'Odisha'],
    ['झारखंड', 'Jharkhand'],
    ['झारखण्ड', 'Jharkhand'],
    ['पश्चिम बंगाल', 'West Bengal'],
    ['जम्मू और कश्मीर', 'Jammu and Kashmir'],
    ['जम्मू-कश्मीर', 'Jammu and Kashmir'],
    // Small typos
    ['Odissa', 'Odisha'],
    ['Orisa', 'Odisha'],
    ['Jharkand', 'Jharkhand'],
    ['Chhatisgarh', 'Chhattisgarh'],
    ['Chattisgarh', 'Chhattisgarh'],
    ['Maharastra', 'Maharashtra'],
    ['Karnatka', 'Karnataka'],
    ['Telengana', 'Telangana'],
    ['Andra Pradesh', 'Andhra Pradesh'],
    ['Utter Pradesh', 'Uttar Pradesh'],
    // A city in the state box
    ['Bhubaneswar', 'Odisha'],
    ['Rourkela', 'Odisha'],
    ['Angul', 'Odisha'],
    ['Kendujhar', 'Odisha'],
    ['Jamshedpur', 'Jharkhand'],
    ['Bangalore', 'Karnataka'],
    ['Manipal', 'Karnataka'],
    ['Leh', 'Ladakh'],
    // Place text with several parts
    ['Angul, Odisha', 'Odisha'],
    ['Angul, Odisha, India', 'Odisha'],
    ['Odisha 759122', 'Odisha'],
    ['Odisha - 759122', 'Odisha'],
    ['Jharsuguda (Odisha)', 'Odisha'],
    ['Other - Sikkim', 'Sikkim'],
  ])('%s → %s', (text, state) => {
    expect(findState(text)).toBe(state);
  });

  it.each([
    ['', 'empty'],
    ['   ', 'blank'],
    ['Other', 'the phone app "Other" chip'],
    ['N/A', 'not applicable'],
    ['-', 'a dash'],
    ['India', 'the country'],
    ['asdf', 'nonsense'],
    ['Odi', 'too short to fix'],
    ['XY', 'an unknown code'],
    ['UT', 'only "union territory"'],
    ['NCR', 'spans Delhi, Haryana and Uttar Pradesh'],
    ['Aurangabad', 'a city in two states'],
    ['Bhubaneswar, Maharashtra', 'two different states'],
    ['751001', 'only a pincode'],
    ['California', 'not in India'],
  ])('%s gives no state (%s)', (text) => {
    expect(findState(text)).toBeUndefined();
  });

  it('handles null and undefined', () => {
    expect(findState(null)).toBeUndefined();
    expect(findState(undefined)).toBeUndefined();
  });
});

describe('stateFromName (search)', () => {
  it('finds names, old names and other languages', () => {
    expect(stateFromName('orissa')).toBe('Odisha');
    expect(stateFromName('ओडिशा')).toBe('Odisha');
    expect(stateFromName('Tamil Nadu')).toBe('Tamil Nadu');
  });

  it('does not treat codes, cities or typos as a state, so search stays exact', () => {
    expect(stateFromName('or')).toBeUndefined();
    expect(stateFromName('up')).toBeUndefined();
    expect(stateFromName('Rourkela')).toBeUndefined();
    expect(stateFromName('Odissa')).toBeUndefined();
    expect(stateFromName('welder')).toBeUndefined();
    expect(stateFromName('')).toBeUndefined();
  });
});

describe('isNoState', () => {
  it.each([
    '',
    '  ',
    'Other',
    'others',
    'OTHER',
    'NA',
    'N/A',
    'n.a.',
    'None',
    'nil',
    '-',
    '--',
    'Not applicable',
  ])('"%s" means no state', (text) => {
    expect(isNoState(text)).toBe(true);
  });

  it('a real state is not "no state"', () => {
    expect(isNoState('Odisha')).toBe(false);
    expect(isNoState(null)).toBe(true);
  });
});

describe('stateOfPincode', () => {
  it.each([
    ['751001', 'Odisha'], // Bhubaneswar
    ['769001', 'Odisha'], // Rourkela
    ['110001', 'Delhi'],
    ['400001', 'Maharashtra'],
    ['403001', 'Goa'], // inside the Maharashtra range
    ['560001', 'Karnataka'],
    ['600001', 'Tamil Nadu'],
    ['500001', 'Telangana'],
    ['530001', 'Andhra Pradesh'],
    ['492001', 'Chhattisgarh'],
    ['831001', 'Jharkhand'], // Jamshedpur
    ['800001', 'Bihar'], // Patna
    ['737101', 'Sikkim'], // inside the West Bengal range
    ['744101', 'Andaman and Nicobar Islands'],
    ['248001', 'Uttarakhand'], // Dehradun, inside the Uttar Pradesh range
    ['263001', 'Uttarakhand'],
    ['226001', 'Uttar Pradesh'], // Lucknow
    ['190001', 'Jammu and Kashmir'],
    ['194101', 'Ladakh'],
    ['781001', 'Assam'],
    ['799001', 'Tripura'],
    ['795001', 'Manipur'],
    ['796001', 'Mizoram'],
    ['797001', 'Nagaland'],
    ['793001', 'Meghalaya'],
    ['791111', 'Arunachal Pradesh'],
    ['75 1001', 'Odisha'],
  ])('%s → %s', (pincode, state) => {
    expect(stateOfPincode(pincode)).toBe(state);
  });

  it.each([
    ['160017', 'Chandigarh or Mohali'],
    ['605001', 'Puducherry or Tamil Nadu'],
    ['682001', 'Kerala or Lakshadweep'],
    ['396230', 'Gujarat or Dadra and Nagar Haveli'],
    ['247667', 'Uttar Pradesh or Uttarakhand'],
    ['813210', 'Bihar or Jharkhand'],
    ['75100', 'too short'],
    ['7510011', 'too long'],
    ['051001', 'starts with 0'],
    ['951001', 'starts with 9'],
    ['abcdef', 'letters'],
    ['', 'empty'],
  ])('%s gives no state (%s)', (pincode) => {
    expect(stateOfPincode(pincode)).toBeUndefined();
  });

  it('handles null', () => {
    expect(stateOfPincode(null)).toBeUndefined();
  });
});

describe('stateOfCity', () => {
  it('knows Odisha districts in both spellings and the main towns', () => {
    expect(stateOfCity('Baleshwar')).toBe('Odisha');
    expect(stateOfCity('Balasore')).toBe('Odisha');
    expect(stateOfCity('  rourkela ')).toBe('Odisha');
    expect(stateOfCity('Navi Mumbai')).toBe('Maharashtra');
  });

  it('gives nothing for unknown towns or names used in two states', () => {
    expect(stateOfCity('Aurangabad')).toBeUndefined();
    expect(stateOfCity('Bilaspur')).toBeUndefined();
    expect(stateOfCity('Some Village')).toBeUndefined();
    expect(stateOfCity(null)).toBeUndefined();
  });
});

describe('fillState and resolveState', () => {
  it('keeps a chosen state, even when the city is elsewhere', () => {
    expect(fillState('Jharkhand', 'Rourkela', '769001')).toBe('Jharkhand');
  });

  it('with no state, uses the city, then the pincode', () => {
    expect(fillState(null, 'Rourkela', null)).toBe('Odisha');
    expect(fillState(null, 'Unknown Town', '831001')).toBe('Jharkhand');
    expect(fillState(undefined, 'Rourkela', '831001')).toBe('Odisha');
    expect(fillState(null, 'Unknown Town', '160017')).toBeNull();
    expect(fillState(null, null, null)).toBeNull();
  });

  it('resolves saved free text for the cleanup', () => {
    expect(resolveState({ state: 'orissa ' })).toBe('Odisha');
    expect(resolveState({ state: 'Other', city: 'Angul' })).toBe('Odisha');
    expect(resolveState({ state: '', city: null, pincode: '751001' })).toBe('Odisha');
    expect(resolveState({ state: null })).toBeNull();
    expect(resolveState({ state: 'asdf', city: 'Angul' })).toBeUndefined();
  });
});

describe('typoDistance', () => {
  it('counts missing, extra, wrong and swapped letters', () => {
    expect(typoDistance('odisha', 'odisha', 2)).toBe(0);
    expect(typoDistance('odisa', 'odisha', 2)).toBe(1);
    expect(typoDistance('odissha', 'odisha', 2)).toBe(1);
    expect(typoDistance('odissa', 'odisha', 2)).toBe(1);
    expect(typoDistance('odihsa', 'odisha', 2)).toBe(1);
    expect(typoDistance('abc', 'odisha', 2)).toBe(3);
  });
});
