import { DateTime } from 'luxon';
import { addDays, weekdayOf } from '../../core/time.ts';

/**
 * Turns a typed sentence into an intent and details. Plain rules, no model:
 * words are corrected for typos, each intent adds up points for the words it knows, and the best total wins.
 */
export type Intent =
  | 'book'
  | 'reschedule'
  | 'cancel'
  | 'wait'
  | 'visits'
  | 'doctors'
  | 'hours'
  | 'location'
  | 'parking'
  | 'payment'
  | 'fees'
  | 'bring'
  | 'checkin'
  | 'late'
  | 'contact'
  | 'medical'
  | 'greeting'
  | 'thanks'
  | 'help';

/** Points per word or phrase. Phrases are matched after typo correction. */
const INTENTS: Record<Intent, Record<string, number>> = {
  book: {
    book: 3,
    booking: 2,
    reserve: 3,
    schedule: 2,
    appointment: 2,
    consult: 2,
    consultation: 1.5,
    visit: 1,
    'fix an appointment': 3,
    'see a doctor': 3,
    'need a doctor': 3,
    'want to see': 2,
    'need to see': 2,
    'like to see': 2,
    'meet the doctor': 2,
  },
  reschedule: {
    reschedule: 4,
    postpone: 4,
    prepone: 4,
    move: 3,
    shift: 3,
    change: 3,
    push: 2,
    'different time': 2,
    'another time': 2,
    'different day': 2,
    'another day': 2,
  },
  cancel: {
    cancel: 4,
    cancellation: 3,
    delete: 3,
    remove: 2,
    'call off': 3,
    'cant come': 3,
    'cant make it': 3,
    'cannot come': 3,
    'cannot make it': 3,
    'not coming': 3,
  },
  wait: {
    wait: 3,
    waiting: 3,
    queue: 3,
    position: 3,
    token: 2,
    turn: 2,
    ahead: 2,
    'how long': 2,
    'in line': 2,
    'how many people': 2,
  },
  visits: {
    upcoming: 3,
    'my appointment': 2.5,
    'my appointments': 3,
    'my visits': 3,
    'my visit': 2,
    'my booking': 2,
    'my bookings': 3,
    'when is my': 2,
    'do i have': 2.5,
  },
  doctors: {
    doctors: 3,
    available: 2.5,
    availability: 2.5,
    free: 2,
    slots: 2.5,
    slot: 1.5,
    specialist: 2,
    specialists: 2,
    doctor: 1,
    'which doctor': 2,
    'who is': 1,
  },
  hours: {
    open: 3,
    opening: 3,
    hours: 3,
    timings: 3,
    timing: 2.5,
    close: 2.5,
    closed: 2.5,
    closing: 3,
    'what time do': 1,
    holiday: 2,
    holidays: 2,
  },
  location: { address: 3, location: 3, located: 3, directions: 3, where: 2, reach: 2, map: 2 },
  parking: { parking: 4, park: 3, car: 1.5, bike: 1.5 },
  payment: { pay: 3, payment: 3, card: 2, cash: 2, upi: 3, insurance: 3, gpay: 3, refund: 2 },
  fees: { fee: 3, fees: 3, cost: 3, price: 3, charge: 3, charges: 3, 'how much': 2 },
  bring: {
    bring: 3,
    carry: 3,
    documents: 3,
    document: 2,
    papers: 2,
    reports: 2,
    prescription: 1.5,
    prescriptions: 1.5,
    'photo id': 2,
  },
  checkin: { checkin: 4, 'check in': 4, qr: 3, scan: 3, arrived: 2, reached: 2, 'im here': 3 },
  late: { late: 3, delayed: 3, 'running late': 2, traffic: 2, grace: 2 },
  contact: {
    phone: 3,
    contact: 3,
    call: 2,
    number: 1.5,
    reception: 2.5,
    receptionist: 3,
    human: 3,
    person: 1,
    staff: 2,
    email: 2,
  },
  medical: {
    medicine: 3,
    medicines: 3,
    medication: 3,
    tablet: 3,
    tablets: 3,
    dose: 3,
    dosage: 3,
    treatment: 2.5,
    cure: 3,
    diagnosis: 3,
    diagnose: 3,
    symptom: 2.5,
    symptoms: 2.5,
    fever: 2.5,
    cough: 2.5,
    pain: 2.5,
    headache: 2.5,
    headaches: 2.5,
    rash: 2.5,
    vomiting: 2.5,
    sick: 2.5,
    ill: 2.5,
    infection: 2.5,
    unwell: 2.5,
    'should i take': 3,
    'is it serious': 3,
    cancer: 2.5,
    diabetes: 2.5,
    pregnant: 2.5,
  },
  greeting: {
    hello: 2.5,
    hi: 2.5,
    hey: 2.5,
    namaste: 2.5,
    'good morning': 2.5,
    'good afternoon': 2.5,
    'good evening': 2.5,
  },
  thanks: { thanks: 2.5, thank: 2.5, thankyou: 2.5, great: 2, bye: 2.5 },
  help: { help: 2.5, options: 2.5, menu: 2.5, 'what can you do': 3 },
};

/** Every group must have one of its words in the message. Wrong alarms are acceptable here, missed ones are not. */
const URGENT: string[][] = [
  [
    'emergency',
    'ambulance',
    'unconscious',
    'seizure',
    'seizures',
    'convulsions',
    'stroke',
    'overdose',
    'poison',
    'poisoned',
    'poisoning',
    'choking',
    'anaphylaxis',
    'fainted',
    'collapsed',
    'paralysed',
    'paralyzed',
  ],
];
const URGENT_PAIRS: [string[], string[]][] = [
  [
    ['chest', 'heart'],
    ['pain', 'pains', 'hurts', 'hurting', 'tight', 'tightness', 'pressure', 'attack', 'ache'],
  ],
  [
    ['breathe', 'breathing', 'breath'],
    [
      'cant',
      'cannot',
      'not',
      'difficulty',
      'difficult',
      'trouble',
      'short',
      'shortness',
      'hard',
      'stopped',
      'struggling',
    ],
  ],
  [
    ['bleeding', 'blood'],
    ['heavy', 'heavily', 'severe', 'lot', 'stop', 'stopping', 'vomiting', 'coughing', 'wont', 'badly', 'much'],
  ],
  [
    ['severe', 'unbearable', 'extreme'],
    ['pain', 'headache', 'burn', 'burns', 'allergic', 'allergy', 'injury'],
  ],
  [['hurt'], ['myself', 'himself', 'herself']],
  [
    ['slurred', 'numb', 'drooping'],
    ['speech', 'face', 'arm', 'side'],
  ],
  [
    ['baby', 'child', 'son', 'daughter', 'he', 'she'],
    ['unresponsive', 'limp', 'swallowed'],
  ],
];

/** Suicide and self-harm get their own reply. Checked before the physical emergencies above. */
const CRISIS = ['suicide', 'suicidal'];
const SELF = ['myself', 'himself', 'herself', 'self'];
const CRISIS_PAIRS: [string[], string[]][] = [
  [['kill', 'killing', 'harm', 'harming', 'hurting', 'cutting'], SELF],
  [['end', 'ending'], ['life']],
];
const CRISIS_PHRASES =
  / (want to|wants to|wanna) (die|end it) | (dont|not) want to live | (end|ending) it all | take my (own )?life | better off dead | (want to|wants to|wanna|going to|might) hurt (my|him|her) ?self /;

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
/** Short forms and spellings that are not typing mistakes. */
const ALIASES: Record<string, string> = {
  mon: 'monday',
  tue: 'tuesday',
  tues: 'tuesday',
  wed: 'wednesday',
  thu: 'thursday',
  thur: 'thursday',
  thurs: 'thursday',
  fri: 'friday',
  sat: 'saturday',
  sun: 'sunday',
  jan: 'january',
  feb: 'february',
  mar: 'march',
  apr: 'april',
  jun: 'june',
  jul: 'july',
  aug: 'august',
  sep: 'september',
  sept: 'september',
  oct: 'october',
  nov: 'november',
  dec: 'december',
  tmrw: 'tomorrow',
  tmr: 'tomorrow',
  tomo: 'tomorrow',
  tom: 'tomorrow',
  '2moro': 'tomorrow',
  kal: 'tomorrow',
  aaj: 'today',
  appt: 'appointment',
  appts: 'appointments',
  apt: 'appointment',
  resched: 'reschedule',
  dr: 'doctor',
  doc: 'doctor',
  docs: 'doctors',
  pls: 'please',
  plz: 'please',
  thx: 'thanks',
  rs: 'fee',
  timetable: 'timings',
  midday: 'noon',
};
const EXTRA_WORDS = [
  ...WEEKDAYS,
  ...MONTHS,
  'today',
  'tomorrow',
  'tonight',
  'yesterday',
  'after',
  'before',
  'morning',
  'afternoon',
  'evening',
  'noon',
  'earliest',
  'soonest',
  'week',
  'next',
  'appointments',
  'visits',
  'please',
];
/** Real words that sit one letter from a known word. Without this, "I want" would be read as "I wait". */
const REAL_WORDS = new Set(
  (
    'want went what whats back look took cook more most love last least rate part dark cancer lost coat post past then than often feel feet free fine four five time take ' +
    'talk walk weak were here there their they them this that with will have has had hand hard card care case come some same name game make made like line live long ' +
    'child chair cheap clean clear class cold could would should shall about above again other others open over under your youre four mind find kind hour house horse ' +
    'plan play place phase photo hurt heart head heat hear year near read ready real really reason right night light might still shirt start state stay son sons sun sum ' +
    'meet need seen send sent does done down from form for word work world weeks days date dates data each every ever never even event'
  ).split(' '),
);

const words = (table: Record<string, unknown>) => Object.keys(table).flatMap((k) => k.split(' '));
const VOCABULARY = new Set([
  ...Object.values(INTENTS).flatMap(words),
  ...URGENT.flat(),
  ...URGENT_PAIRS.flat(2),
  ...CRISIS,
  ...CRISIS_PAIRS.flat(2),
  ...EXTRA_WORDS,
]);

/** Edit distance where swapping two neighbouring letters counts as one mistake. Stops caring above 2. */
export function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) rows[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = best;
    }
  }
  return rows[a.length]![b.length]!;
}

/** The first letter must match and short words allow no mistakes, because most short words are one letter apart. */
function closest(token: string, candidates: Iterable<string>): string | null {
  let best: string | null = null;
  let bestDistance = 3;
  for (const word of candidates) {
    if (word.length < 4 || word[0] !== token[0]) continue;
    const distance = editDistance(token, word);
    if (distance <= (word.length >= 8 ? 2 : 1) && distance < bestDistance) [best, bestDistance] = [word, distance];
  }
  return best;
}

const isKnown = (token: string) => VOCABULARY.has(token) || REAL_WORDS.has(token);
const NUMBER_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
];

export function tokenize(text: string): string[] {
  const clean = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/\b([ap])\.\s?m\b\.?/g, '$1m')
    .replace(/(\d)\s*([ap]m)\b/g, '$1$2');
  return clean.match(/\d+(?:[:./-]\d+)*(?:st|nd|rd|th|am|pm)?|[a-z][a-z0-9]*|\d[a-z0-9]*/g) ?? [];
}

const correct = (token: string): string => {
  const known = ALIASES[token] ?? token;
  if (/^\d/.test(known) || isKnown(known)) return known;
  return closest(known, VOCABULARY) ?? known;
};

// ---- Dates and times ----

export type TimeWish = { exact: number } | { from: number; to: number };
export interface FoundDate {
  /** Null when the words name a date that does not exist, such as 31 February. */
  date: string | null;
  /** "to Friday" is where a visit should go. "my Monday visit" is which visit. */
  afterTo: boolean;
}

function findDates(tokens: string[], today: string): FoundDate[] {
  const found: FoundDate[] = [];
  const makeDate = (day: number, month: number, year?: number): string | null => {
    const thisYear = Number(today.slice(0, 4));
    const at = (y: number) => {
      const d = DateTime.fromObject({ year: y, month, day }, { zone: 'utc' });
      return d.isValid ? d.toISODate() : null;
    };
    if (year !== undefined) return at(year < 100 ? 2000 + year : year);
    const date = at(thisYear);
    // "3 January" said in December means next year.
    return date !== null && date >= today ? date : (at(thisYear + 1) ?? date);
  };
  const dayNumber = (token: string | undefined) => {
    const m = token?.match(/^(\d{1,2})(st|nd|rd|th)?$/);
    return m && Number(m[1]) >= 1 && Number(m[1]) <= 31 ? Number(m[1]) : null;
  };
  const yearAt = (i: number) => (/^20\d\d$/.test(tokens[i] ?? '') ? Number(tokens[i]) : undefined);

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const start = i;
    let date: string | null | undefined;
    const month = MONTHS.indexOf(token) + 1;
    const numeric = token.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?$/);
    if (token === 'day' && tokens[i + 1] === 'after' && tokens[i + 2] === 'tomorrow') {
      date = addDays(today, 2);
      i += 2;
    } else if (token === 'today' || token === 'tonight') date = today;
    else if (token === 'tomorrow') date = addDays(today, 1);
    else if (token === 'yesterday') date = addDays(today, -1);
    else if (token === 'in' && /^\d+$/.test(tokens[i + 1] ?? '') && /^(days?|weeks?)$/.test(tokens[i + 2] ?? '')) {
      date = addDays(today, Math.min(Number(tokens[i + 1]), 400) * (tokens[i + 2]!.startsWith('week') ? 7 : 1));
      i += 2;
    } else if (token === 'next' && tokens[i + 1] === 'week') {
      date = addDays(today, 8 - weekdayOf(today));
      i += 1;
    } else if (WEEKDAYS.includes(token)) {
      const ahead = (WEEKDAYS.indexOf(token) + 1 - weekdayOf(today) + 7) % 7;
      const nextWeek = tokens[i - 1] === 'next';
      // "Next Friday" is the Friday of next week, as most people in India use it. The reply always shows the full date.
      date = nextWeek ? addDays(today, 7 - weekdayOf(today) + WEEKDAYS.indexOf(token) + 1) : addDays(today, ahead);
      // In "Mon 4 Jan" the number decides.
      if (dayNumber(tokens[i + 1]) && MONTHS.includes(tokens[i + 2] ?? '')) continue;
    } else if (numeric) {
      date = makeDate(Number(numeric[1]), Number(numeric[2]), numeric[3] ? Number(numeric[3]) : undefined);
    } else if (month > 0 && dayNumber(tokens[i + 1])) {
      date = makeDate(dayNumber(tokens[i + 1])!, month, yearAt(i + 2));
      i += yearAt(i + 2) ? 2 : 1;
    } else if (dayNumber(token)) {
      const next = tokens[i + 1] === 'of' ? i + 2 : i + 1;
      const named = MONTHS.indexOf(tokens[next] ?? '') + 1;
      if (named > 0) {
        date = makeDate(dayNumber(token)!, named, yearAt(next + 1));
        i = yearAt(next + 1) ? next + 1 : next;
      } else if (/(st|nd|rd|th)$/.test(token)) {
        // "On the 5th": this month, or the next one if it has passed.
        const base = DateTime.fromISO(today, { zone: 'utc' });
        const day = dayNumber(token)!;
        date = [0, 1, 2]
          .map((m) => base.startOf('month').plus({ months: m }))
          .filter((m) => day <= m.daysInMonth!)
          .map((m) => m.set({ day }).toISODate()!)
          .find((d) => d >= today)!;
      }
    }
    if (date !== undefined) {
      const before = tokens.slice(Math.max(0, start - 2), start);
      found.push({ date, afterTo: before.includes('to') || before.includes('until') });
    }
  }
  return found;
}

const PARTS: Record<string, { from: number; to: number }> = {
  morning: { from: 0, to: 720 },
  afternoon: { from: 720, to: 1020 },
  evening: { from: 1020, to: 1440 },
  tonight: { from: 1020, to: 1440 },
};

function findTime(tokens: string[], bareNumbers: boolean): TimeWish | null {
  const part = tokens.find((t) => t in PARTS);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    let minute: number | null = null;
    const m = token.match(/^(\d{1,2})(?:[:.](\d{2}))?(am|pm)?$/);
    const previous = tokens[i - 1] ?? '';
    const cue =
      /^(at|around|about|by|after|before|from|past|till|until)$/.test(previous) ||
      (previous === 'to' && tokens[i - 2] === 'quarter');
    if (token === 'noon') minute = 720;
    else if (m) {
      let hour = Number(m[1]);
      const minutes = Number(m[2] ?? 0);
      // "9am", "10:15" and "9 o'clock" are always times, even straight after "5 Jan".
      const marked = Boolean(m[2] ?? m[3]) || tokens[i + 1] === 'oclock';
      const dateLike =
        !marked &&
        (MONTHS.includes(tokens[i + 1] ?? '') ||
          MONTHS.includes(previous) ||
          /^(days?|weeks?|people|years?)$/.test(tokens[i + 1] ?? ''));
      const clear = marked || cue || bareNumbers;
      if (!clear || dateLike || hour > 23 || minutes > 59 || (m[3] && (hour > 12 || hour === 0))) continue;
      if (m[3] === 'am') hour %= 12;
      else if (m[3] === 'pm') hour = (hour % 12) + 12;
      // With no am or pm, assume clinic hours: 1 to 7 is afternoon or evening, unless they said morning.
      else if (hour >= 1 && hour <= 7 && part !== 'morning') hour += 12;
      else if (hour >= 8 && hour < 12 && (part === 'evening' || part === 'tonight')) hour += 12;
      minute = hour * 60 + minutes;
      if (previous === 'past' && tokens[i - 2] === 'half') minute += 30;
      if (previous === 'past' && tokens[i - 2] === 'quarter') minute += 15;
      if (previous === 'to' && tokens[i - 2] === 'quarter') minute -= 15;
    }
    if (minute === null) continue;
    if (previous === 'after' || previous === 'from') return { from: minute, to: 1440 };
    if (previous === 'before' || previous === 'by') return { from: 0, to: minute };
    return { exact: minute };
  }
  return part ? PARTS[part]! : null;
}

// ---- Doctors ----

export interface DoctorName {
  id: string;
  fullName: string;
  specialty: string;
}
const SPECIALTY_WORDS: [RegExp, string[]][] = [
  [
    /paediat|pediat/i,
    [
      'paediatrician',
      'pediatrician',
      'paediatrics',
      'pediatrics',
      'paediatric',
      'pediatric',
      'child',
      'children',
      'childrens',
      'kid',
      'kids',
      'baby',
      'vaccination',
    ],
  ],
  [/dermat|skin/i, ['dermatologist', 'dermatology', 'skin']],
  [/cardi|heart/i, ['cardiologist', 'cardiology', 'heart']],
  [
    /ortho|bone/i,
    [
      'orthopaedic',
      'orthopedic',
      'orthopaedics',
      'orthopedics',
      'bone',
      'bones',
      'joint',
      'joints',
      'physio',
      'physiotherapy',
    ],
  ],
  [
    /gyn|women/i,
    ['gynaecologist', 'gynecologist', 'gynaecology', 'gynecology', 'gynaec', 'gynae', 'womens', 'obstetrics'],
  ],
  [/ent\b|ear/i, ['ent', 'ear', 'throat', 'nose']],
  [/dent/i, ['dentist', 'dental', 'tooth', 'teeth']],
  [/ophthal|eye/i, ['ophthalmologist', 'eye', 'eyes']],
  [/general|family/i, ['general', 'physician', 'gp', 'family']],
];

function findDoctors(raw: string[], doctors: DoctorName[]): { matches: string[]; specialty: string | null } {
  const nameWords = new Map(doctors.map((d) => [d.id, tokenize(d.fullName).filter((w) => w !== 'dr')]));
  const all = new Set([...nameWords.values()].flat());
  const said = new Set(
    raw.flatMap((token) => {
      if (all.has(token)) return [token];
      const near = isKnown(token) || token in ALIASES ? null : closest(token, all);
      return near ? [near] : [];
    }),
  );
  const score = (id: string) => nameWords.get(id)!.filter((w) => said.has(w)).length;
  const best = Math.max(0, ...doctors.map((d) => score(d.id)));
  if (best > 0) return { matches: doctors.filter((d) => score(d.id) === best).map((d) => d.id), specialty: null };

  for (const [pattern, names] of SPECIALTY_WORDS) {
    const word = raw.find((token) => names.includes(token) || (!isKnown(token) && closest(token, names) !== null));
    if (word) return { matches: doctors.filter((d) => pattern.test(d.specialty)).map((d) => d.id), specialty: word };
  }
  return { matches: [], specialty: null };
}

// ---- Everything together ----

export interface Understood {
  urgent: boolean;
  /** Mentions suicide or self-harm. Always urgent too. */
  crisis: boolean;
  /** Intents by score, best first. Only ones with enough evidence are listed. */
  intents: { intent: Intent; score: number }[];
  /** The patient said not to do something, as in "don't cancel it". */
  negated: boolean;
  dates: FoundDate[];
  time: TimeWish | null;
  earliest: boolean;
  anyDoctor: boolean;
  doctorIds: string[];
  /** The specialty word used, so the reply can say when nobody offers it. */
  specialty: string | null;
  answer: 'yes' | 'no' | null;
  /** Asked to abandon the current conversation. */
  stop: boolean;
  /** "the second one": which of the offered choices, counted from 0. -1 is the last. */
  choice: number | null;
  mentionsVisit: boolean;
  tokens: string[];
}

const MIN_SCORE = 2;
const YES = new Set('yes y yeah yep yup ok okay sure confirm confirmed correct haan ha'.split(' '));
const NO = new Set('no n nope nah nahi'.split(' '));
const YES_FILLER = new Set(
  'please book it move cancel do that go ahead thanks thank you this is the visit appointment my'.split(' '),
);
const CHOICES: Record<string, number> = { first: 0, second: 1, third: 2, fourth: 3, last: -1 };

export function understand(
  text: string,
  context: { today: string; doctors: DoctorName[]; expectsTime: boolean },
): Understood {
  const raw = tokenize(text);
  const digits = raw.map((token, i) => {
    const n = NUMBER_WORDS.indexOf(token);
    return n > 1 || (n === 1 && raw[i - 1] === 'at') ? String(n) : token;
  });
  const tokens = digits.map(correct);
  const joined = ` ${tokens.join(' ')} `;
  const has = (list: string[]) => list.some((w) => tokens.includes(w));

  const pair = ([a, b]: [string[], string[]]) => has(a) && has(b);
  const crisis = has(CRISIS) || CRISIS_PAIRS.some(pair) || CRISIS_PHRASES.test(joined);
  const urgent = crisis || URGENT.some(has) || URGENT_PAIRS.some(pair);

  // "Don't" cancels out the action words that closely follow it.
  const negatedAt = new Set<number>();
  tokens.forEach((t, i) => {
    if (t === 'dont' || t === 'never' || (t === 'not' && tokens[i - 1] === 'do'))
      [1, 2, 3].forEach((k) => negatedAt.add(i + k));
  });
  let negated = false;
  const intents = (Object.keys(INTENTS) as Intent[])
    .map((intent) => {
      let score = 0;
      for (const [phrase, points] of Object.entries(INTENTS[intent])) {
        if (phrase.includes(' ')) {
          if (joined.includes(` ${phrase} `)) score += points;
          continue;
        }
        const at = tokens.indexOf(phrase);
        if (at < 0) continue;
        if (negatedAt.has(at) && (intent === 'cancel' || intent === 'book' || intent === 'reschedule')) negated = true;
        else score += points;
      }
      return { intent, score };
    })
    .filter((s) => s.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score);

  const { matches, specialty } = findDoctors(raw, context.doctors);
  const dates = findDates(tokens, context.today);
  const time = findTime(tokens, context.expectsTime);
  const plainYes = YES.has(tokens[0] ?? '') || joined.startsWith(' go ahead ');
  const answer =
    NO.has(tokens[0] ?? '') || negated
      ? 'no'
      : plainYes && tokens.every((t) => YES.has(t) || YES_FILLER.has(t))
        ? 'yes'
        : null;
  const choiceWord = tokens.length <= 4 ? tokens.find((t) => t in CHOICES) : undefined;

  return {
    urgent,
    crisis,
    intents,
    negated,
    dates,
    time,
    earliest:
      has(['earliest', 'soonest', 'asap']) ||
      joined.includes(' first available ') ||
      joined.includes(' next available ') ||
      joined.includes(' as soon as '),
    anyDoctor: /\b(any|whichever|anyone|either)\b/.test(joined) && !joined.includes(' any time '),
    doctorIds: matches,
    specialty,
    answer,
    stop:
      has(['stop', 'exit', 'quit']) ||
      joined.includes(' never mind ') ||
      joined.includes(' nevermind ') ||
      joined.includes(' start over ') ||
      joined === ' cancel ',
    choice: choiceWord === undefined ? null : CHOICES[choiceWord]!,
    mentionsVisit: has(['appointment', 'appointments', 'visit', 'visits', 'booking', 'bookings']),
    tokens,
  };
}
