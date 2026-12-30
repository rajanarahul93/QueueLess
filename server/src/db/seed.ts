import { hashPassword } from '../core/crypto.ts';
import type { Db } from './types.ts';

/** Public demo password. Seeding is refused when APP_ENV is production. */
export const DEMO_PASSWORD = 'queueless-demo';
const PHONE = '+91 80 5550 0100';

const STAFF = [
  { role: 'admin', name: 'Nandini Rao', email: 'admin@demo.test' },
  { role: 'receptionist', name: 'Farah Sheikh', email: 'reception@demo.test' },
  { role: 'patient', name: 'Arjun Menon', email: 'patient@demo.test' },
] as const;

type Hours = [weekdays: number[], start: number, end: number][];
const WEEKDAYS = [1, 2, 3, 4, 5];
export const DOCTORS: {
  name: string;
  email: string;
  specialty: string;
  bio: string;
  room: string;
  prefix: string;
  slot: number;
  fee: number;
  hours: Hours;
}[] = [
  {
    name: 'Dr Kavita Iyer',
    email: 'doctor@demo.test',
    specialty: 'General medicine',
    bio: 'Family physician for fevers, infections, blood pressure and routine check-ups.',
    room: 'Room 1',
    prefix: 'A',
    slot: 15,
    fee: 500,
    hours: [
      [[1, 2, 3, 4, 5, 6], 9 * 60, 13 * 60],
      [WEEKDAYS, 14 * 60, 18 * 60],
    ],
  },
  {
    name: 'Dr Sameer Khan',
    email: 'khan@demo.test',
    specialty: 'Paediatrics',
    bio: 'Care for babies, children and teenagers, including vaccinations and growth checks.',
    room: 'Room 2',
    prefix: 'B',
    slot: 20,
    fee: 600,
    hours: [
      [[1, 2, 3, 4, 5, 6], 9 * 60 + 30, 13 * 60 + 30],
      [[7], 10 * 60, 13 * 60],
    ],
  },
  {
    name: 'Dr Leela Thomas',
    email: 'thomas@demo.test',
    specialty: 'Dermatology',
    bio: 'Skin, hair and nail conditions, from acne and eczema to mole checks.',
    room: 'Room 3',
    prefix: 'C',
    slot: 15,
    fee: 800,
    hours: [[[1, 3, 5, 6], 11 * 60, 17 * 60]],
  },
  {
    name: 'Dr Rohan Desai',
    email: 'desai@demo.test',
    specialty: 'Orthopaedics',
    bio: 'Joint, back and sports injuries, with follow-up after fractures.',
    room: 'Room 4',
    prefix: 'D',
    slot: 20,
    fee: 900,
    hours: [[[2, 4, 6], 10 * 60, 16 * 60]],
  },
  {
    name: 'Dr Grace Fernandes',
    email: 'fernandes@demo.test',
    specialty: 'Gynaecology',
    bio: 'Women’s health, pregnancy care and routine screening.',
    room: 'Room 5',
    prefix: 'E',
    slot: 20,
    fee: 850,
    hours: [[WEEKDAYS, 10 * 60, 15 * 60]],
  },
];

export async function seedDemo(db: Db): Promise<void> {
  const password_hash = await hashPassword(DEMO_PASSWORD);
  await db
    .insertInto('users')
    .values(STAFF.map(({ role, name, email }) => ({ role, email, full_name: name, phone: PHONE, password_hash })))
    .execute();
  for (const d of DOCTORS) {
    const { id } = await db
      .insertInto('users')
      .values({ role: 'doctor', email: d.email, full_name: d.name, phone: PHONE, password_hash })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('doctors')
      .values({
        id,
        specialty: d.specialty,
        bio: d.bio,
        room: d.room,
        token_prefix: d.prefix,
        slot_minutes: d.slot,
        fee_inr: d.fee,
      })
      .execute();
    await db
      .insertInto('availability_rules')
      .values(
        d.hours.flatMap(([days, start, end]) =>
          days.map((weekday) => ({ doctor_id: id, weekday, start_minute: start, end_minute: end })),
        ),
      )
      .execute();
  }
}
