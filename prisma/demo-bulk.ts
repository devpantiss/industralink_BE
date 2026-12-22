/**
 * A large, realistic demo set for presentations: npm run demo:add (and npm run demo:remove).
 *
 * Adds about 2,400 workers, 160 companies, 650 jobs, 7,000 applications with about 650 hires,
 * and job reports, spread over a year and across India (most in Odisha and the eastern
 * industrial belt), so the admin map, charts and impact numbers have something to show.
 * All names, companies and phone numbers are made up. It is added ON TOP of the normal demo
 * data (seed.ts), which the automatic tests rely on.
 *
 * It looks like real data on every screen (no "demo" tags or addresses): workers have phone
 * numbers only, HR emails are on their company's own domain.
 *
 * Safety:
 * - Every account it makes has NO password, so nobody can log in with them, and carries the
 *   hidden sample mark (lib/sample-accounts.ts), so Google sign-in and emails never reach
 *   whoever really owns an address. demo:remove deletes exactly those accounts, their
 *   companies and everything that hangs off them (jobs, applications, reports), nothing else.
 * - Adding first removes the old set, so running it twice never doubles the numbers.
 * - Same numbers every time (fixed seed), so a rehearsal and the talk look the same.
 * - Local databases only, unless ALLOW_DEMO_DATA is set to the online database's exact host
 *   name (typed on purpose; take a backup first, and remove the set before real users arrive).
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { prisma } from '../src/db/prisma.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { districtOfCity } from '../src/lib/districts.js';
import { BULK_PREFIX } from '../src/lib/sample-accounts.js';

/** Rows made by the first version of this script, before the hidden mark. */
const OLD_DOMAIN = '@bulk.demo';
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const daysAgo = (d: number) => new Date(NOW - d * DAY);

// ───────────────────────── Safety ─────────────────────────

function assertAllowed() {
  const url = process.env.DATABASE_URL ?? '';
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    /* empty */
  }
  if (['localhost', '127.0.0.1', '::1'].includes(host) && process.env.NODE_ENV !== 'production') return;
  if (host && process.env.ALLOW_DEMO_DATA === host) {
    console.warn(`ALLOW_DEMO_DATA: changing demo data on the online database at "${host}".`);
    return;
  }
  throw new Error(
    `Refusing: "${host || 'unknown'}" is not a database on this computer. ` +
      'For an online demo database, set ALLOW_DEMO_DATA to its exact host name (after a backup).',
  );
}

// ───────────────────────── Random, but the same every run ─────────────────────────

let seed = 20261222;
function rand() {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));
const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
const chance = (p: number) => rand() < p;
function weighted<T>(entries: readonly (readonly [T, number])[]): T {
  const total = entries.reduce((s, e) => s + e[1], 0);
  let r = rand() * total;
  for (const [value, w] of entries) {
    r -= w;
    if (r <= 0) return value;
  }
  return entries[entries.length - 1]![0];
}
const some = <T>(list: readonly T[], p: number) => list.filter(() => chance(p));
/** Days ago for a sign-up, more of them recent (the platform is growing). */
const joinedDaysAgo = (maxDays = 365) => Math.floor(maxDays * (1 - Math.sqrt(rand())));

// ───────────────────────── Places ─────────────────────────

/** Towns per state, with how much of the demo each state gets (towns match the map's town list). */
const STATES: {
  state: string;
  weight: number;
  towns: string[];
  names: 'east' | 'south' | 'west' | 'north';
}[] = [
  {
    state: 'Odisha',
    weight: 40,
    names: 'east',
    towns: [
      'Bhubaneswar',
      'Rourkela',
      'Paradip',
      'Talcher',
      'Berhampur',
      'Kalinganagar',
      'Lanjigarh',
      'Damanjodi',
      'Barbil',
      'Joda',
      'Brajrajnagar',
      'Baripada',
      'Angul',
      'Balasore',
      'Bhadrak',
      'Cuttack',
      'Dhenkanal',
      'Jajpur',
      'Jharsuguda',
      'Keonjhar',
      'Koraput',
      'Rayagada',
      'Sambalpur',
      'Sundargarh',
      'Puri',
      'Bargarh',
    ],
  },
  { state: 'Jharkhand', weight: 12, names: 'east', towns: ['Jamshedpur', 'Dhanbad', 'Bokaro', 'Ranchi'] },
  { state: 'Chhattisgarh', weight: 9, names: 'east', towns: ['Bhilai', 'Raipur', 'Korba'] },
  { state: 'West Bengal', weight: 7, names: 'east', towns: ['Kolkata', 'Haldia', 'Durgapur', 'Asansol'] },
  { state: 'Andhra Pradesh', weight: 6, names: 'south', towns: ['Visakhapatnam', 'Kakinada'] },
  {
    state: 'Gujarat',
    weight: 5,
    names: 'west',
    towns: ['Jamnagar', 'Vadodara', 'Ahmedabad', 'Surat', 'Mundra', 'Kandla'],
  },
  {
    state: 'Maharashtra',
    weight: 5,
    names: 'west',
    towns: ['Pune', 'Mumbai', 'Nhava Sheva', 'Nagpur', 'Aurangabad'],
  },
  { state: 'Telangana', weight: 3, names: 'south', towns: ['Hyderabad'] },
  { state: 'Karnataka', weight: 3, names: 'south', towns: ['Bengaluru', 'Mangaluru', 'Ballari'] },
  {
    state: 'Tamil Nadu',
    weight: 3,
    names: 'south',
    towns: ['Chennai', 'Hosur', 'Coimbatore', 'Thoothukudi'],
  },
  { state: 'Bihar', weight: 2, names: 'north', towns: ['Patna'] },
  { state: 'Uttar Pradesh', weight: 1.5, names: 'north', towns: ['Noida', 'Kanpur'] },
  { state: 'Madhya Pradesh', weight: 1.5, names: 'north', towns: ['Singrauli', 'Indore'] },
  { state: 'Haryana', weight: 1, names: 'north', towns: ['Gurugram', 'Faridabad'] },
  { state: 'Kerala', weight: 0.6, names: 'south', towns: ['Kochi'] },
  { state: 'Punjab', weight: 0.4, names: 'north', towns: ['Ludhiana'] },
  { state: 'Delhi', weight: 0.4, names: 'north', towns: ['Delhi'] },
  { state: 'Assam', weight: 0.4, names: 'east', towns: ['Guwahati'] },
  { state: 'Goa', weight: 0.2, names: 'west', towns: ['Vasco da Gama'] },
];
const STATE_PICK = STATES.map((s) => [s, s.weight] as const);
/** Odisha towns where heavy industry is, so they get more people. */
const ODISHA_BIG = [
  'Rourkela',
  'Talcher',
  'Angul',
  'Paradip',
  'Kalinganagar',
  'Jharsuguda',
  'Bhubaneswar',
  'Barbil',
  'Keonjhar',
];
const townIn = (s: (typeof STATES)[number]) =>
  s.state === 'Odisha' && chance(0.6) ? pick(ODISHA_BIG) : pick(s.towns);

// ───────────────────────── People ─────────────────────────

const FIRST = {
  east: {
    male: [
      'Ramesh',
      'Suresh',
      'Bikash',
      'Sukanta',
      'Pradeep',
      'Manoj',
      'Santosh',
      'Ranjit',
      'Debasis',
      'Prakash',
      'Sanjay',
      'Ajit',
      'Bijay',
      'Rabindra',
      'Tapan',
      'Amit',
      'Dillip',
      'Subrat',
      'Niranjan',
      'Kailash',
      'Birendra',
      'Rajesh',
      'Sunil',
      'Abhijit',
      'Soumya',
      'Arun',
      'Hemant',
      'Lalit',
      'Jagannath',
      'Gopal',
    ],
    female: [
      'Sasmita',
      'Rashmita',
      'Puja',
      'Sunita',
      'Mamata',
      'Priyanka',
      'Jyoti',
      'Laxmi',
      'Rinki',
      'Sabita',
      'Anita',
      'Swati',
      'Bandana',
      'Madhusmita',
      'Kabita',
    ],
    last: [
      'Behera',
      'Sahoo',
      'Nayak',
      'Das',
      'Mohanty',
      'Pradhan',
      'Swain',
      'Rout',
      'Jena',
      'Mahato',
      'Mallick',
      'Barik',
      'Sethi',
      'Majhi',
      'Tudu',
      'Hansda',
      'Munda',
      'Oraon',
      'Singh',
      'Mondal',
      'Ghosh',
      'Patra',
      'Panda',
      'Biswal',
      'Sahu',
      'Kisku',
      'Soren',
    ],
  },
  south: {
    male: [
      'Srinivas',
      'Venkatesh',
      'Ravi',
      'Naresh',
      'Murali',
      'Prasad',
      'Karthik',
      'Senthil',
      'Ramesh',
      'Suresh',
      'Mahesh',
      'Ganesh',
      'Rajan',
      'Anil',
      'Vijay',
    ],
    female: ['Lakshmi', 'Padma', 'Revathi', 'Divya', 'Kavitha', 'Shanthi', 'Anitha', 'Sowmya'],
    last: [
      'Reddy',
      'Naidu',
      'Rao',
      'Kumar',
      'Murugan',
      'Pillai',
      'Gowda',
      'Shetty',
      'Raju',
      'Varma',
      'Nair',
      'Babu',
    ],
  },
  west: {
    male: [
      'Rahul',
      'Sachin',
      'Vikas',
      'Nilesh',
      'Ganesh',
      'Kiran',
      'Jayesh',
      'Hitesh',
      'Mahesh',
      'Sandeep',
      'Tushar',
      'Pravin',
    ],
    female: ['Pooja', 'Sneha', 'Manisha', 'Komal', 'Nisha', 'Rupal', 'Kavita'],
    last: [
      'Patil',
      'Jadhav',
      'Pawar',
      'Shinde',
      'Patel',
      'Desai',
      'Solanki',
      'Chauhan',
      'More',
      'Gaikwad',
      'Parmar',
      'Rathod',
    ],
  },
  north: {
    male: [
      'Rajesh',
      'Sunil',
      'Vinod',
      'Pankaj',
      'Rakesh',
      'Ashok',
      'Mukesh',
      'Deepak',
      'Manoj',
      'Ravinder',
      'Satish',
      'Ajay',
    ],
    female: ['Sunita', 'Neha', 'Rekha', 'Poonam', 'Seema', 'Anjali', 'Geeta'],
    last: [
      'Yadav',
      'Singh',
      'Kumar',
      'Sharma',
      'Verma',
      'Gupta',
      'Mishra',
      'Prasad',
      'Paswan',
      'Chaudhary',
      'Rawat',
      'Tiwari',
    ],
  },
} as const;

const TRADE_PICK = [
  ['welder', 16],
  ['electrician', 13],
  ['fitter', 13],
  ['machine_operator', 12],
  ['driver', 12],
  ['crane_operator', 6],
  ['helper', 14],
  ['security', 6],
  ['supervisor', 5],
  ['other', 3],
] as const;
const OTHER_TRADES = [
  'Rigger',
  'Scaffolder',
  'Blaster',
  'Mason',
  'Painter',
  'Pipe fitter',
  'Instrument technician',
];
const EXPERIENCE_PICK = [
  ['fresher', 22],
  ['1_2', 30],
  ['3_5', 28],
  ['5_plus', 20],
] as const;
const QUALS: Record<string, string[]> = {
  welder: ['ITI (Welder)', '10th'],
  electrician: ['ITI (Electrician)', 'Diploma (Electrical)', '10th'],
  fitter: ['ITI (Fitter)', '10th'],
  machine_operator: ['ITI (Machinist)', '10th', '12th'],
  driver: ['10th', '8th'],
  crane_operator: ['10th', 'ITI (Fitter)'],
  helper: ['8th', '10th'],
  security: ['10th', '12th'],
  supervisor: ['Diploma (Mechanical)', 'B.Tech', '12th'],
  other: ['10th', 'ITI'],
};
const LICENCES: Record<string, string[]> = {
  driver: ['HMV licence', 'LMV licence'],
  crane_operator: ['Crane operator licence', 'HMV licence'],
  electrician: ['Wireman licence'],
  welder: ['6G welding certificate'],
  supervisor: ['DGMS Mining Mate certificate', 'Safety officer certificate'],
};
const LANGS: Record<string, string[]> = {
  east: ['Odia', 'Hindi', 'Bengali', 'English'],
  south: ['Telugu', 'Tamil', 'Kannada', 'Hindi', 'English'],
  west: ['Marathi', 'Gujarati', 'Hindi', 'English'],
  north: ['Hindi', 'English', 'Punjabi'],
};
/** Rough monthly pay by trade, in rupees: [fresher, 5+ years]. */
const PAY: Record<string, [number, number]> = {
  welder: [16000, 34000],
  electrician: [16000, 32000],
  fitter: [15000, 30000],
  machine_operator: [15000, 30000],
  driver: [15000, 28000],
  crane_operator: [20000, 40000],
  helper: [11000, 16000],
  security: [12000, 18000],
  supervisor: [25000, 55000],
  other: [13000, 26000],
};
const EXP_STEP: Record<string, number> = { fresher: 0, '1_2': 0.3, '3_5': 0.6, '5_plus': 1 };
const payFor = (trade: string, exp: string) => {
  const [lo, hi] = PAY[trade]!;
  return Math.round((lo + (hi - lo) * EXP_STEP[exp]!) / 500) * 500;
};

// ───────────────────────── Companies and jobs ─────────────────────────

const SECTOR_PICK = [
  ['mining', 26],
  ['metals', 30],
  ['shipping', 10],
  ['petroleum', 9],
  ['logistics', 15],
  ['automotive', 10],
] as const;
const NAME_START = [
  'Kalinga',
  'Mahanadi',
  'Utkal',
  'Brahmani',
  'Baitarani',
  'Eastern Ridge',
  'Damodar',
  'Godavari',
  'Kaveri',
  'Narmada',
  'Sahyadri',
  'Coastline',
  'Silverline',
  'Bluestone',
  'Ironhill',
  'Redsoil',
  'Sunrise',
  'Trident',
  'Pioneer',
  'Vasundhara',
  'Konark Valley',
  'Chilika',
  'Simlipal',
  'Deccan Plate',
  'Bayview',
];
const NAME_END: Record<string, string[]> = {
  mining: ['Minerals', 'Mining Services', 'Ores', 'Earthmovers'],
  metals: ['Alloys', 'Steel Works', 'Metal Industries', 'Castings', 'Ferro Products'],
  shipping: ['Port Services', 'Marine Works', 'Stevedores'],
  petroleum: ['Petro Services', 'Energy Services', 'Pipeline Works'],
  logistics: ['Freight Carriers', 'Logistics', 'Transport Co.'],
  automotive: ['Auto Components', 'Forgings', 'Engineering Works'],
};
const TITLES: Record<string, string[]> = {
  welder: ['Welder (MIG/TIG)', 'Arc Welder', '6G Pipe Welder', 'Structural Welder'],
  electrician: ['Electrician', 'HT Electrician', 'Plant Electrician', 'Maintenance Electrician'],
  fitter: ['Mechanical Fitter', 'Pipe Fitter', 'Maintenance Fitter'],
  machine_operator: ['CNC Machine Operator', 'Dumper Operator', 'Excavator Operator', 'Lathe Operator'],
  driver: ['HMV Driver', 'Tipper Driver', 'Trailer Driver', 'Forklift Driver'],
  crane_operator: ['Crane Operator', 'EOT Crane Operator', 'Hydra Crane Operator'],
  helper: ['Plant Helper', 'Loading Helper', 'Site Helper', 'Mechanical Helper'],
  security: ['Security Guard', 'Gate Security Guard'],
  supervisor: ['Shift Supervisor', 'Safety Supervisor', 'Mining Mate', 'Production Supervisor'],
  other: ['Rigger', 'Scaffolder', 'Blaster'],
};
const JOB_TRADES: Record<string, (typeof TRADE_PICK)[number][0][]> = {
  mining: ['machine_operator', 'driver', 'fitter', 'electrician', 'helper', 'supervisor', 'other'],
  metals: ['welder', 'fitter', 'electrician', 'crane_operator', 'machine_operator', 'helper', 'supervisor'],
  shipping: ['crane_operator', 'driver', 'helper', 'security', 'fitter'],
  petroleum: ['welder', 'fitter', 'electrician', 'supervisor', 'helper'],
  logistics: ['driver', 'helper', 'security', 'supervisor'],
  automotive: ['machine_operator', 'welder', 'fitter', 'electrician', 'helper'],
};
/** One line about each company, by industry. */
const ABOUT: Record<string, (city: string, state: string) => string> = {
  mining: (city) => `Open-cast mining and mineral handling around ${city}.`,
  metals: (city) => `Steel, alloy and casting plant with its own maintenance teams in ${city}.`,
  shipping: (city) => `Cargo handling, berth operations and ship repair at ${city}.`,
  petroleum: (city) => `Pipeline, refinery and tank-farm maintenance services near ${city}.`,
  logistics: (_city, state) => `Heavy freight, plant logistics and warehousing across ${state}.`,
  automotive: (city) => `Forged and machined parts for vehicle makers, with a plant in ${city}.`,
};
const FEE_TEXT = 'Asked workers to pay a "registration fee" before the interview';

// ───────────────────────── Build ─────────────────────────

interface Person {
  id: string;
  state: string;
  city: string;
  trade: string;
  createdDaysAgo: number;
}

export async function removeBulk(): Promise<{ users: number; companies: number }> {
  const companies = await prisma.company.findMany({
    where: {
      members: {
        some: { OR: [{ googleId: { startsWith: BULK_PREFIX } }, { email: { endsWith: OLD_DOMAIN } }] },
      },
    },
    select: { id: true },
  });
  const ids = companies.map((c) => c.id);
  // Companies first: their jobs, applications, events and reports go with them.
  for (let i = 0; i < ids.length; i += 500)
    await prisma.company.deleteMany({ where: { id: { in: ids.slice(i, i + 500) } } });
  const users = await prisma.user.deleteMany({
    where: { OR: [{ googleId: { startsWith: BULK_PREFIX } }, { email: { endsWith: OLD_DOMAIN } }] },
  });
  return { users: users.count, companies: ids.length };
}

async function inChunks<T>(rows: T[], save: (chunk: T[]) => Promise<unknown>, size = 1000) {
  for (let i = 0; i < rows.length; i += size) await save(rows.slice(i, i + size));
}

export async function addBulk(opts: { workers?: number; companies?: number } = {}) {
  const WORKERS = opts.workers ?? 2400;
  const COMPANIES = opts.companies ?? 160;

  // ── Workers ──
  const users: Prisma.UserCreateManyInput[] = [];
  const profiles: Prisma.WorkerProfileCreateManyInput[] = [];
  const people: Person[] = [];
  for (let i = 0; i < WORKERS; i++) {
    const place = weighted(STATE_PICK);
    const city = townIn(place);
    const gender = weighted([
      ['male', 79],
      ['female', 16],
      [null, 5],
    ] as const);
    const names = FIRST[place.names];
    const first = pick(gender === 'female' ? names.female : names.male);
    const last = pick(names.last);
    const name = `${first} ${last}`;
    const trade =
      gender === 'female'
        ? weighted([
            ['helper', 30],
            ['machine_operator', 20],
            ['electrician', 15],
            ['security', 15],
            ['supervisor', 10],
            ['welder', 5],
            ['fitter', 5],
          ] as const)
        : weighted(TRADE_PICK);
    const exp = weighted(EXPERIENCE_PICK);
    const created = joinedDaysAgo();
    const id = randomUUID();
    const blocked = chance(0.006);
    users.push({
      id,
      role: 'worker',
      name,
      // Unique for every i (7919 shares no factor with 10^8), but not in order.
      phone: `+91${pick(['6', '7', '8', '9'])}0${String((i * 7919 + 4_271_403) % 100_000_000).padStart(8, '0')}`,
      googleId: `${BULK_PREFIX}${id}`,
      onboarded: true,
      status: blocked ? 'blocked' : 'active',
      createdAt: daysAgo(created),
      lastLoginAt: daysAgo(Math.max(0, created - int(0, created))),
    });
    const quals = QUALS[trade]!;
    profiles.push({
      userId: id,
      trade,
      customTrade: trade === 'other' ? pick(OTHER_TRADES) : null,
      experience: exp,
      qualifications: [pick(quals), ...(chance(0.3) ? [pick(quals)] : [])].filter(
        (q, k, a) => a.indexOf(q) === k,
      ),
      licences: LICENCES[trade] && chance(0.6) ? [pick(LICENCES[trade]!)] : [],
      skills: [],
      languages: (() => {
        const spoken = some(LANGS[place.names]!, 0.55).slice(0, 3);
        return spoken.length ? spoken : [LANGS[place.names]![0]!];
      })(),
      city,
      state: place.state,
      district: place.state === 'Odisha' ? (districtOfCity(city) ?? null) : null,
      willingToRelocate: chance(0.45),
      expectedPay: chance(0.85) ? payFor(trade, exp) + int(-2, 4) * 500 : null,
      shiftPreference: pick(['day', 'night', 'rotational', 'any']),
      availability: weighted([
        ['immediate', 60],
        ['15_days', 25],
        ['30_days', 15],
      ] as const),
      employmentType: pick(['permanent', 'contract', 'any']),
      gender,
      dob: new Date(Date.UTC(2026 - int(19, 52), int(0, 11), int(1, 28))),
      safetyTrainingHours: chance(0.42)
        ? weighted([
            [8, 20],
            [16, 25],
            [24, 15],
            [40, 25],
            [80, 10],
            [120, 5],
          ] as const)
        : null,
      createdAt: daysAgo(created),
    });
    people.push({ id, state: place.state, city, trade, createdDaysAgo: created });
  }

  // ── Companies (one HR account each) ──
  const companyRows: Prisma.CompanyCreateManyInput[] = [];
  const hrUsers: Prisma.UserCreateManyInput[] = [];
  const companies: {
    id: string;
    hrId: string;
    sector: string;
    state: string;
    city: string;
    ok: boolean;
    created: number;
  }[] = [];
  const usedCompany = new Set<string>();
  for (let i = 0; i < COMPANIES; i++) {
    const sector = weighted(SECTOR_PICK);
    let name: string;
    do {
      name = `${pick(NAME_START)} ${pick(NAME_END[sector]!)} ${pick(['Pvt Ltd', 'Pvt Ltd', 'Ltd', 'LLP'])}`;
    } while (usedCompany.has(name.replace(/ (Pvt Ltd|Ltd|LLP)$/, '')));
    usedCompany.add(name.replace(/ (Pvt Ltd|Ltd|LLP)$/, ''));
    const place =
      sector === 'shipping'
        ? pick(
            STATES.filter((s) =>
              [
                'Odisha',
                'Andhra Pradesh',
                'Gujarat',
                'Maharashtra',
                'West Bengal',
                'Tamil Nadu',
                'Kerala',
                'Goa',
              ].includes(s.state),
            ),
          )
        : weighted(STATE_PICK);
    const city = sector === 'shipping' && place.state === 'Odisha' ? 'Paradip' : townIn(place);
    const verification = weighted([
      ['approved', 88],
      ['pending', 8],
      ['rejected', 4],
    ] as const);
    const created = joinedDaysAgo(400);
    const id = randomUUID();
    const hrId = randomUUID();
    const blocked = verification === 'approved' && chance(0.02);
    const hrName = `${pick<string>([...FIRST[place.names].male, ...FIRST[place.names].female])} ${pick(FIRST[place.names].last)}`;
    companyRows.push({
      id,
      name,
      sector,
      size: pick(['10–50', '50–200', '200–1,000', '1,000+']),
      city,
      state: place.state,
      address: `Plot ${int(2, 240)}, Industrial Estate, ${city}`,
      about: ABOUT[sector]!(city, place.state),
      hrName,
      hrDesignation: pick(['HR Manager', 'HR Executive', 'Plant HR Head', 'Recruitment Lead']),
      sites: [],
      hiringType: chance(0.8) ? 'direct' : 'agency',
      verification,
      verifiedAt: verification === 'approved' ? daysAgo(Math.max(0, created - int(1, 6))) : null,
      rejectionReason: verification === 'rejected' ? 'The documents did not match the company name.' : null,
      status: blocked ? 'blocked' : 'active',
      createdAt: daysAgo(created),
    });
    hrUsers.push({
      id: hrId,
      role: 'employer',
      name: hrName,
      email: `${hrName.toLowerCase().replace(/\s+/g, '.')}@${name
        .replace(/ (Pvt Ltd|Ltd|LLP)$/, '')
        .toLowerCase()
        .replace(/[^a-z]/g, '')}.in`,
      googleId: `${BULK_PREFIX}${hrId}`,
      onboarded: true,
      companyId: id,
      createdAt: daysAgo(created),
      lastLoginAt: daysAgo(int(0, 20)),
    });
    companies.push({
      id,
      hrId,
      sector,
      state: place.state,
      city,
      ok: verification === 'approved' && !blocked,
      created,
    });
  }

  // ── Jobs ──
  const jobs: Prisma.JobCreateManyInput[] = [];
  const jobInfo: {
    id: string;
    state: string;
    city: string;
    trade: string;
    posted: number;
    open: boolean;
    hiresWanted: number;
  }[] = [];
  const DEADLINE = (days: number) => new Date(new Date(NOW + days * DAY).toISOString().slice(0, 10));
  for (const c of companies) {
    if (!c.ok && chance(0.7)) continue; // pending / rejected companies rarely have jobs yet
    const count = int(1, 7);
    for (let k = 0; k < count; k++) {
      const trade = pick(JOB_TRADES[c.sector]!);
      const exp = weighted(EXPERIENCE_PICK);
      const base = payFor(trade, exp);
      const daily = (trade === 'helper' || trade === 'other') && chance(0.35);
      const status = weighted([
        ['active', 72],
        ['closed', 22],
        ['draft', 6],
      ] as const);
      const posted = status === 'active' ? int(0, Math.min(60, c.created)) : int(20, Math.max(25, c.created));
      const removed = status === 'active' && chance(0.012);
      const otherSite = chance(0.2);
      const place = otherSite ? weighted(STATE_PICK) : STATES.find((s) => s.state === c.state)!;
      const city = otherSite ? townIn(place) : c.city;
      const id = randomUUID();
      const benefits = [
        ...(chance(0.6) ? ['pf_esi'] : []),
        ...(chance(0.45) ? ['food'] : []),
        ...(chance(0.35) ? ['stay'] : []),
        ...(chance(0.3) ? ['transport'] : []),
        ...(chance(0.4) ? ['overtime'] : []),
        ...(c.sector === 'mining' || c.sector === 'petroleum' ? (chance(0.5) ? ['hazard_pay'] : []) : []),
      ];
      const openings = weighted([
        [1, 15],
        [2, 20],
        [5, 25],
        [10, 20],
        [20, 12],
        [40, 8],
      ] as const);
      jobs.push({
        id,
        companyId: c.id,
        createdById: c.hrId,
        title: pick(TITLES[trade]!),
        trade,
        sector: c.sector,
        jobType: weighted([
          ['full_time', 65],
          ['contract', 28],
          ['walk_in', 7],
        ] as const),
        shift: weighted([
          ['day', 50],
          ['rotational', 35],
          ['night', 15],
        ] as const),
        workHours: '8 hours, 6 days a week',
        payMin: daily ? Math.round(base / 26 / 10) * 10 : base,
        payMax: daily ? Math.round((base * 1.15) / 26 / 10) * 10 : base + int(1, 6) * 1000,
        payPeriod: daily ? 'day' : 'month',
        payType: pick(['in_hand', 'ctc']),
        openings,
        experience: exp,
        qualifications: [pick(QUALS[trade]!)],
        licences: LICENCES[trade] && chance(0.5) ? [pick(LICENCES[trade]!)] : [],
        benefits,
        responsibilities: [],
        requirements: [],
        city,
        state: place.state,
        district: place.state === 'Odisha' ? (districtOfCity(city) ?? null) : null,
        status,
        postedAt: status === 'draft' ? null : daysAgo(posted),
        deadline:
          status === 'active'
            ? chance(0.7)
              ? DEADLINE(int(7, 60))
              : null
            : status === 'closed'
              ? DEADLINE(-int(1, 30))
              : null,
        removedByAdmin: removed,
        removedReason: removed ? FEE_TEXT : null,
        createdAt: daysAgo(posted + int(0, 2)),
      });
      if (status !== 'draft') {
        jobInfo.push({
          id,
          state: place.state,
          city,
          trade,
          posted,
          open: status === 'active' && !removed,
          hiresWanted: Math.max(1, Math.round(openings * (0.25 + rand() * 0.35))),
        });
      }
    }
  }

  // ── Applications, timeline events and hires ──
  const apps: Prisma.ApplicationCreateManyInput[] = [];
  const events: Prisma.ApplicationEventCreateManyInput[] = [];
  const byState = new Map<string, typeof jobInfo>();
  for (const j of jobInfo) byState.set(j.state, [...(byState.get(j.state) ?? []), j]);
  const hiredWorkers = new Set<string>();
  const hiresByJob = new Map<string, number>();
  const seen = new Set<string>();
  const companyOfJob = new Map(jobs.map((j) => [j.id as string, j.createdById as string]));
  for (const p of people) {
    const tries = weighted([
      [0, 25],
      [1, 20],
      [2, 18],
      [3, 15],
      [5, 12],
      [8, 10],
    ] as const);
    for (let t = 0; t < tries; t++) {
      // Most people apply close to home, some travel for work.
      const local = chance(0.8);
      const pool = local ? (byState.get(p.state) ?? jobInfo) : jobInfo;
      const sameTrade = pool.filter((j) => j.trade === p.trade);
      const job = pick(sameTrade.length && chance(0.75) ? sameTrade : pool);
      const key = `${job.id}|${p.id}`;
      if (seen.has(key)) continue;
      // Applied after both the job was posted and the worker joined.
      const applied = int(0, Math.min(job.posted, p.createdDaysAgo));
      seen.add(key);
      const hires = hiresByJob.get(job.id) ?? 0;
      const canHire = !hiredWorkers.has(p.id) && hires < job.hiresWanted && applied >= 4;
      const stage =
        canHire && chance(0.33)
          ? 'hired'
          : weighted([
              ['applied', 30],
              ['shortlisted', 14],
              ['interview', 8],
              ['offer', 3],
              ['rejected', 38],
              ['withdrawn', 7],
            ] as const);
      if (stage === 'hired') {
        hiredWorkers.add(p.id);
        hiresByJob.set(job.id, hires + 1);
      }
      const id = randomUUID();
      const appliedAt = daysAgo(applied + rand());
      apps.push({
        id,
        jobId: job.id,
        workerId: p.id,
        stage,
        createdAt: appliedAt,
        seenAt: stage === 'applied' && chance(0.5) ? null : appliedAt,
      });
      events.push({ applicationId: id, type: 'applied', createdAt: appliedAt, byUserId: p.id });
      if (stage !== 'applied' && stage !== 'withdrawn') {
        const by = companyOfJob.get(job.id) ?? null;
        const step = (d: number) => new Date(Math.min(NOW, appliedAt.getTime() + d * DAY));
        if (stage !== 'rejected')
          events.push({
            applicationId: id,
            type: 'shortlisted',
            createdAt: step(1 + rand() * 3),
            byUserId: by,
          });
        if (stage === 'interview' || stage === 'offer' || stage === 'hired')
          events.push({
            applicationId: id,
            type: 'interview',
            createdAt: step(3 + rand() * 3),
            byUserId: by,
          });
        if (stage === 'offer' || stage === 'hired')
          events.push({ applicationId: id, type: 'offer', createdAt: step(5 + rand() * 4), byUserId: by });
        if (stage === 'hired')
          events.push({
            applicationId: id,
            type: 'hired',
            createdAt: step(Math.min(applied, 6 + rand() * 18)),
            byUserId: by,
          });
        if (stage === 'rejected')
          events.push({ applicationId: id, type: 'rejected', createdAt: step(2 + rand() * 8), byUserId: by });
      }
      if (stage === 'withdrawn')
        events.push({
          applicationId: id,
          type: 'withdrawn',
          createdAt: new Date(appliedAt.getTime() + DAY),
          byUserId: p.id,
        });
    }
  }

  // ── Job reports (some handled, some open) ──
  const reports: Prisma.JobReportCreateManyInput[] = [];
  const admin = await prisma.user.findFirst({ where: { role: 'admin' }, select: { id: true } });
  for (const j of jobs.filter((x) => x.removedByAdmin)) {
    reports.push({
      jobId: j.id!,
      reporterId: pick(people).id,
      reason: 'asks_money',
      details: 'They asked for money to "confirm" the interview.',
      status: 'job_removed',
      resolvedById: admin?.id ?? null,
      resolvedAt: daysAgo(int(0, 10)),
      resolvedNote: 'Removed: asking workers for money.',
      createdAt: daysAgo(int(10, 20)),
    });
  }
  const active = jobs.filter((x) => x.status === 'active' && !x.removedByAdmin);
  for (let i = 0; i < 38; i++) {
    const open = i < 9;
    const at = int(1, 90);
    reports.push({
      jobId: pick(active).id!,
      reporterId: pick(people).id,
      reason: weighted([
        ['wrong_details', 40],
        ['fake', 15],
        ['unsafe', 15],
        ['asks_money', 10],
        ['other', 20],
      ] as const),
      details: pick([
        'The pay written here is different from what they said on the phone.',
        'The site address is wrong.',
        'No safety shoes or helmets given at the site.',
        'Could not reach anyone at this company.',
        'The job was already filled.',
      ]),
      status: open ? 'open' : pick(['dismissed', 'dismissed', 'job_removed'] as const),
      resolvedById: open ? null : (admin?.id ?? null),
      resolvedAt: open ? null : daysAgo(Math.max(0, at - int(0, 3))),
      resolvedNote: open ? null : 'Checked with the company.',
      createdAt: daysAgo(at),
    });
  }

  // ── Save ──
  await inChunks(companyRows, (c) => prisma.company.createMany({ data: c }));
  await inChunks(users.concat(hrUsers), (c) => prisma.user.createMany({ data: c }));
  await inChunks(profiles, (c) => prisma.workerProfile.createMany({ data: c }));
  await inChunks(jobs, (c) => prisma.job.createMany({ data: c }));
  await inChunks(apps, (c) => prisma.application.createMany({ data: c }));
  await inChunks(events, (c) => prisma.applicationEvent.createMany({ data: c }), 2000);
  await inChunks(reports, (c) => prisma.jobReport.createMany({ data: c }));

  return {
    workers: users.length,
    companies: companyRows.length,
    jobs: jobs.length,
    applications: apps.length,
    hires: apps.filter((a) => a.stage === 'hired').length,
    reports: reports.length,
  };
}

// ───────────────────────── Command line ─────────────────────────

async function main() {
  assertAllowed();
  const mode = process.argv[2];
  if (mode !== 'add' && mode !== 'remove') throw new Error('Use: tsx prisma/demo-bulk.ts add|remove');
  const removed = await removeBulk();
  if (removed.users || removed.companies)
    console.warn(`Removed the old demo set: ${removed.users} accounts, ${removed.companies} companies.`);
  if (mode === 'add') {
    const added = await addBulk();
    console.warn(
      `Added: ${added.workers} workers, ${added.companies} companies, ${added.jobs} jobs, ` +
        `${added.applications} applications (${added.hires} hired), ${added.reports} job reports.`,
    );
    console.warn('Tip: press Refresh on the admin map; its numbers are kept for 5 minutes.');
  }
}

if (process.argv[1]?.endsWith('demo-bulk.ts')) {
  main()
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
