import { describe, expect, it } from 'vitest';
import { editDistance, understand, type Intent } from '../../src/modules/chat/language.ts';
import { EMPTY, stepOf } from '../../src/modules/chat/service.ts';

const doctors = [
  { id: 'kavita', fullName: 'Dr Kavita Iyer', specialty: 'General medicine' },
  { id: 'sameer', fullName: 'Dr Sameer Khan', specialty: 'Paediatrics' },
  { id: 'leela', fullName: 'Dr Leela Thomas', specialty: 'Dermatology' },
  { id: 'rohan', fullName: 'Dr Rohan Desai', specialty: 'Orthopaedics' },
  { id: 'imran', fullName: 'Dr Imran Khan', specialty: 'Orthopaedics' },
];
// Monday 4 January 2027.
const read = (text: string, expectsTime = false) => understand(text, { today: '2027-01-04', doctors, expectsTime });
const top = (text: string) => read(text).intents[0]?.intent ?? null;

describe('intents', () => {
  const cases: [Intent | null, string[]][] = [
    [
      'book',
      [
        'I want to book an appointment',
        'book dr iyer tomorrow at 5',
        'can i see a doctor',
        'fix an appointment for friday',
        'bok an apointment',
        'need to see dr khan',
        'reserve a slot',
        'book for fever tomorrow',
        'I need an appointment',
      ],
    ],
    [
      'reschedule',
      [
        'move my appointment',
        'reschedule my visit to friday',
        'please postpone my booking',
        'can I prepone my appointment',
        'change my appointment to 5 pm',
        'reshedule',
        'shift my appointment to another day',
      ],
    ],
    [
      'cancel',
      [
        'cancel my appointment',
        'please cancle my booking',
        "I can't make it tomorrow",
        'cancel the visit with dr khan',
        'delete my booking',
        'canel appointment',
      ],
    ],
    [
      'wait',
      [
        'how long is my wait',
        'how long do I have to wait?',
        'what is my position in the queue',
        'how many people are ahead of me',
        'when is my turn',
        'wating time',
      ],
    ],
    ['visits', ['when is my appointment', 'show my appointments', 'my upcoming visits', 'do i have an appointment']],
    [
      'doctors',
      ['which doctors are available', 'is dr khan available tomorrow', 'who is free today', 'list of doctors'],
    ],
    ['hours', ['what are your opening hours', 'when do you open', 'are you closed on sunday', 'clinic timings']],
    ['location', ['where are you', 'what is the clinic address', 'how do i reach you']],
    ['parking', ['is there parking', 'where can i park my car', 'parkng available?']],
    ['payment', ['can i pay by card', 'do you accept upi', 'do you take insurance']],
    ['fees', ['how much is the consultation fee', 'what does it cost', 'consultation charges']],
    ['bring', ['what should i bring', 'which documents do i need to carry']],
    ['checkin', ['how do i check in', 'where do i scan the qr']],
    ['late', ['i am running late', 'what if i am late', 'stuck in traffic, will be late']],
    ['contact', ['what is your phone number', 'talk to a human', 'reception number']],
    ['medical', ['which medicine should i take', 'I have a fever', 'what dose of paracetamol', 'is it serious']],
    ['greeting', ['hello', 'hi there', 'namaste']],
    ['thanks', ['thank you', 'thanks a lot']],
    ['help', ['help', 'what can you do']],
    [null, ['asdf qwer', 'the weather is nice', 'I want more', 'blue elephants']],
  ];
  it.each(cases.flatMap(([intent, texts]) => texts.map((text) => ({ text, intent }))))(
    '"$text" is $intent',
    ({ text, intent }) => {
      expect(top(text)).toBe(intent);
    },
  );
  it('does not act on something the patient says not to do', () => {
    for (const text of ["don't cancel my appointment", 'do not cancel it', 'never cancel that']) {
      expect(read(text)).toMatchObject({ negated: true, answer: 'no' });
      expect(read(text).intents.map((i) => i.intent)).not.toContain('cancel');
    }
  });
});

describe('typing mistakes', () => {
  it('counts swapped letters as one mistake', () => {
    expect(editDistance('cancle', 'cancel')).toBe(1);
    expect(editDistance('book', 'book')).toBe(0);
    expect(editDistance('a', 'abcdef')).toBeGreaterThan(2);
  });
  it('leaves real words alone', () => {
    expect(top('I want cancer screening')).not.toBe('cancel');
    expect(read('I want to').intents.map((i) => i.intent)).not.toContain('wait');
  });
});

describe('urgent symptoms', () => {
  it.each([
    'I have chest pain',
    'my chest hurts',
    "I can't breathe",
    'he is having difficulty breathing',
    'shortness of breath',
    'she is unconscious',
    'heavy bleeding',
    'the bleeding wont stop',
    'book an appointment, severe headache',
    'heart attack',
    'this is an emergency',
    'chest paim',
    'dificulty breathing',
    'my baby is unresponsive',
    'his face is numb',
  ])('%s', (text) => expect(read(text).urgent).toBe(true));
  it.each([
    'I have a mild fever',
    'book a heart check up',
    'I want to end this chat',
    'blood test results',
    'my son has a cough',
  ])('not: %s', (text) => expect(read(text).urgent).toBe(false));
});

describe('thoughts of suicide or self-harm', () => {
  it.each([
    'I want to kill myself',
    'im going to kill my self',
    'i feel suicidal',
    'feeling sucidal',
    'I want to die',
    'i wanna die',
    "I don't want to live anymore",
    'thinking about ending my life',
    'I want to end it all',
    'i want to hurt myself',
    'my son wants to kill himself',
    'self harm',
    'i keep hurting myself',
  ])('%s', (text) => expect(read(text)).toMatchObject({ urgent: true, crisis: true }));
  it.each(['I hurt myself falling off my bike', 'heavy bleeding', 'he took an overdose'])('urgent only: %s', (text) =>
    expect(read(text)).toMatchObject({ urgent: true, crisis: false }),
  );
  it.each(['I want to end this chat', 'cancel it all', 'do you live here'])('neither: %s', (text) =>
    expect(read(text)).toMatchObject({ urgent: false, crisis: false }),
  );
});

describe('a time straight after a date', () => {
  it.each([
    ['book dr iyer 5 jan 9am', 540],
    ['book dr iyer 5 jan 10:15am', 615],
    ['book dr iyer 5 jan 2:30pm', 870],
    ['book dr iyer 5 jan 9 am', 540],
    ['book dr iyer 5th january 9 oclock', 540],
    ['book dr iyer jan 5 9am', 540],
    ['book dr iyer 5 jan at 9am', 540],
    ['book dr iyer 9am 5 jan', 540],
    ['book dr iyer 5/1 at 9am', 540],
    ['book dr iyer tuesday 9am', 540],
  ])('%s', (text, minute) => {
    const { dates, time } = read(text);
    expect(dates.map((d) => d.date)).toEqual(['2027-01-05']);
    expect(time).toEqual({ exact: minute });
  });
  it('still reads the number in a date as a date', () => {
    expect(read('5 jan', true).time).toBeNull();
    expect(read('jan 5', true).time).toBeNull();
    expect(read('5 jan 2027', true).time).toBeNull();
  });
});

describe('dates', () => {
  it.each([
    ['today', '2027-01-04'],
    ['tomorrow', '2027-01-05'],
    ['tommorow', '2027-01-05'],
    ['tmrw', '2027-01-05'],
    ['day after tomorrow', '2027-01-06'],
    ['friday', '2027-01-08'],
    ['on wensday', '2027-01-06'],
    ['monday', '2027-01-04'],
    ['next friday', '2027-01-15'],
    ['next monday', '2027-01-11'],
    ['next week', '2027-01-11'],
    ['in 3 days', '2027-01-07'],
    ['in two weeks', '2027-01-18'],
    ['12 jan', '2027-01-12'],
    ['12th of January', '2027-01-12'],
    ['January 12', '2027-01-12'],
    ['12/1', '2027-01-12'],
    ['12-01-2027', '2027-01-12'],
    ['on the 7th', '2027-01-07'],
    ['the 2nd', '2027-02-02'],
    ['3 jan', '2028-01-03'],
    ['yesterday', '2027-01-03'],
    ['Tue 12 Jan at 5:00 pm', '2027-01-12'],
  ])('%s', (text, date) => {
    expect(read(text).dates.map((d) => d.date)).toEqual([date]);
  });
  it('recognises dates that do not exist, and messages with no date', () => {
    expect(read('31 february').dates).toEqual([{ date: null, afterTo: false }]);
    expect(read('book dr iyer at 5 pm').dates).toEqual([]);
    expect(read('there are 5 people').dates).toEqual([]);
  });
  it('separates where a visit is from where it should go', () => {
    expect(read('move my friday visit to next monday').dates).toEqual([
      { date: '2027-01-08', afterTo: false },
      { date: '2027-01-11', afterTo: true },
    ]);
  });
});

describe('times', () => {
  const exact = (h: number, m = 0) => ({ exact: h * 60 + m });
  it.each([
    ['5pm', exact(17)],
    ['at 5 pm', exact(17)],
    ['5:30 p.m.', exact(17, 30)],
    ['5.30 pm', exact(17, 30)],
    ['17:30', exact(17, 30)],
    ['at 5', exact(17)],
    ['at 10', exact(10)],
    ['at five', exact(17)],
    ['10 am', exact(10)],
    ['half past 4', exact(16, 30)],
    ['quarter to 5', exact(16, 45)],
    ["11 o'clock", exact(11)],
    ['noon', exact(12)],
    ['12 am', exact(0)],
    ['at 7 in the morning', exact(7)],
    ['after 4', { from: 960, to: 1440 }],
    ['before 11', { from: 0, to: 660 }],
    ['morning', { from: 0, to: 720 }],
    ['tomorrow evening', { from: 1020, to: 1440 }],
  ])('%s', (text, time) => expect(read(text).time).toEqual(time));
  it('only reads a bare number as a time when a time was asked for', () => {
    expect(read('5').time).toBeNull();
    expect(read('5', true).time).toEqual(exact(17));
    expect(read('5 january', true).time).toBeNull();
    expect(read('at 25:00').time).toBeNull();
  });
});

describe('doctors', () => {
  it.each([
    ['dr iyer', ['kavita']],
    ['Kavita', ['kavita']],
    ['doctor iyr', ['kavita']],
    ['dr thmoas', ['leela']],
    ['sameer khan', ['sameer']],
    ['dr khan', ['sameer', 'imran']],
    ['skin doctor', ['leela']],
    ['a child specialist', ['sameer']],
    ['pediatrician', ['sameer']],
    ['orthopedic', ['rohan', 'imran']],
  ])('%s', (text, ids) => expect(read(text).doctorIds).toEqual(ids));
  it('says when no doctor has that specialty', () =>
    expect(read('i need a dentist')).toMatchObject({ doctorIds: [], specialty: 'dentist' }));
});

describe('answers', () => {
  it.each([
    ['yes', 'yes'],
    ['Yes, book it', 'yes'],
    ['ok go ahead', 'yes'],
    ['go ahead', 'yes'],
    ['no', 'no'],
    ['no thanks', 'no'],
    ['yes but at 6', null],
    ['yesterday', null],
    ['maybe', null],
    ['is yes the answer', null],
  ])('%s', (text, value) => expect(read(text).answer).toBe(value));
});

describe('conversation steps', () => {
  it('asks for what is missing, in order, and only confirms when nothing is', () => {
    expect(stepOf(EMPTY)).toBe('idle');
    const book = { ...EMPTY, flow: 'book' as const };
    expect(stepOf(book)).toBe('choose_doctor');
    expect(stepOf({ ...book, doctorId: 'x' })).toBe('choose_day');
    expect(stepOf({ ...book, doctorId: 'x', date: 'd' })).toBe('choose_time');
    expect(stepOf({ ...book, doctorId: 'x', date: 'd', startAt: 's' })).toBe('confirm');
    expect(stepOf({ ...EMPTY, flow: 'reschedule', doctorId: 'x' })).toBe('choose_visit');
    expect(stepOf({ ...EMPTY, flow: 'cancel' })).toBe('choose_visit');
    expect(stepOf({ ...EMPTY, flow: 'cancel', visitId: 'v' })).toBe('confirm');
  });
});
