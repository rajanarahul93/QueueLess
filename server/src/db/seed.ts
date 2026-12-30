import type { AppointmentStatus, QueueStatus } from '@queueless/shared';
import type { Insertable } from 'kysely';
import { hashPassword } from '../core/crypto.ts';
import { addDays, addMinutes, localDateOf, toInstant } from '../core/time.ts';
import { loadCalendars } from '../modules/doctors/repo.ts';
import { slotsOn, windowsOn } from '../modules/doctors/slots.ts';
import { createRandom, simulateDay } from '../modules/estimates/simulate.ts';
import { getSettings } from '../modules/settings/service.ts';
import { DOCTORS, PATIENT_NAMES, REASONS } from './seed-data.ts';
import type { AppointmentsTable, Db, QueueEntriesTable } from './types.ts';

/** Public demo password. Seeding is refused when APP_ENV is production. */
export const DEMO_PASSWORD = 'queueless-demo';
const PHONE = '+91 80 5550 0100';
const HISTORY_DAYS = 60;

const STAFF = [
  { role: 'admin', name: 'Nandini Rao', email: 'admin@demo.test' },
  { role: 'receptionist', name: 'Farah Sheikh', email: 'reception@demo.test' },
  { role: 'patient', name: 'Arjun Menon', email: 'patient@demo.test' },
] as const;

type Doctor = (typeof DOCTORS)[number] & { id: string };
type Patient = { id: string; full_name: string };

export async function seedDemo(db: Db, now: Date): Promise<void> {
  const random = createRandom(20270101);
  const settings = await getSettings(db);
  const today = localDateOf(now, settings.timezone);
  const { doctors, patients, arjun } = await seedPeople(db);
  const pickReason = () => REASONS[random.int(REASONS.length)]!;
  const calendars = await loadCalendars(
    db,
    doctors.map((d) => ({ id: d.id, slotMinutes: d.slot })),
    addDays(today, -HISTORY_DAYS),
    addDays(today, settings.maxDaysAhead),
    settings.timezone,
  );

  for (const doctor of doctors) {
    const calendar = calendars.get(doctor.id)!;
    // Past days are played out with the same queue rules the app uses.
    for (let back = HISTORY_DAYS; back >= 1; back--) {
      const date = addDays(today, -back);
      const day = windowsOn(calendar, date, settings.timezone).flatMap((window) =>
        simulateDay(random, {
          open: window.startAt,
          close: window.endAt,
          slotMinutes: doctor.slot,
          meanMinutes: doctor.mean,
          variation: 0.45,
          bookedShare: 0.68,
          noShowRate: 0.09,
          walkInsPerHour: 0.9,
          graceMinutes: settings.graceMinutes,
        }),
      );
      const used = new Set<string>();
      const person = (): Patient => {
        for (;;) {
          const p = patients[random.int(patients.length)]!;
          if (!used.has(p.id) && used.add(p.id)) return p;
        }
      };
      await insertDay(
        db,
        doctor,
        date,
        day.map((p) => ({
          patient: person(),
          slotAt: p.slotAt,
          status: p.arrivedAt ? 'completed' : null,
          appointmentStatus: p.arrivedAt ? 'completed' : 'no_show',
          reason: pickReason(),
          emergencyReason: p.isEmergency ? 'Severe pain' : null,
          arrivedAt: p.arrivedAt,
          effectiveAt: p.effectiveAt,
          calledAt: p.calledAt,
          startedAt: p.startedAt,
          finishedAt: p.finishedAt,
        })),
      );
    }

    // Future bookings, so calendars look lived-in.
    const future: Insertable<AppointmentsTable>[] = [];
    for (let ahead = 1; ahead <= 14; ahead++) {
      const date = addDays(today, ahead);
      for (const slot of slotsOn(calendar, date, settings.timezone, now, 0)) {
        if (random.next() > 0.55 - ahead * 0.03) continue;
        future.push(
          appointmentRow(
            doctor,
            patients[random.int(patients.length)]!,
            slot.startAt,
            date,
            'booked',
            pickReason(),
            now,
          ),
        );
      }
    }
    // A random patient may already be busy at that time. The constraints decide, and that slot stays free.
    if (future.length > 0)
      await db
        .insertInto('appointments')
        .values(future)
        .onConflict((oc) => oc.doNothing())
        .execute();
  }
  await seedToday(db, now, today, settings.timezone, doctors, patients, arjun);
}

async function seedPeople(db: Db) {
  const password_hash = await hashPassword(DEMO_PASSWORD);
  const staff = await db
    .insertInto('users')
    .values(STAFF.map(({ role, name, email }) => ({ role, email, full_name: name, phone: PHONE, password_hash })))
    .returning(['id', 'email', 'full_name'])
    .execute();
  const patients: Patient[] = await db
    .insertInto('users')
    .values(
      PATIENT_NAMES.map((name, i) => ({
        role: 'patient' as const,
        // These accounts have no password, so nobody can log in to them.
        email: `${name.toLowerCase().replaceAll(/[^a-z]+/g, '.')}.${i}@patients.demo.test`,
        full_name: name,
        phone: `+91 80 5550 ${String(1000 + i)}`,
        password_hash: null,
      })),
    )
    .returning(['id', 'full_name'])
    .execute();
  const doctors: Doctor[] = [];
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
    doctors.push({ ...d, id });
  }
  return { doctors, patients, arjun: staff.find((s) => s.email === 'patient@demo.test')! };
}

const appointmentRow = (
  doctor: Doctor,
  patient: Patient,
  startAt: Date,
  date: string,
  status: AppointmentStatus,
  reason: string,
  now: Date,
): Insertable<AppointmentsTable> => ({
  doctor_id: doctor.id,
  patient_id: patient.id,
  service_date: date,
  start_at: startAt,
  end_at: addMinutes(startAt, doctor.slot),
  status,
  reason,
  created_at: startAt < now ? addMinutes(startAt, -2 * 1440) : now,
  updated_at: startAt < now ? startAt : now,
});

interface SeedVisit {
  patient: Patient;
  slotAt: Date | null;
  /** Null when the patient never reached the queue. */
  status: QueueStatus | null;
  appointmentStatus: AppointmentStatus;
  reason: string;
  emergencyReason?: string | null;
  arrivedAt: Date | null;
  effectiveAt: Date;
  calledAt?: Date | null;
  startedAt?: Date | null;
  finishedAt?: Date | null;
}

async function insertDay(
  db: Db,
  doctor: Doctor,
  date: string,
  visits: SeedVisit[],
  now = new Date(8.64e15),
): Promise<void> {
  if (visits.length === 0) return;
  const booked = visits.filter((v) => v.slotAt);
  const appointmentIds = new Map<SeedVisit, string>();
  if (booked.length > 0) {
    const rows = await db
      .insertInto('appointments')
      .values(booked.map((v) => appointmentRow(doctor, v.patient, v.slotAt!, date, v.appointmentStatus, v.reason, now)))
      .returning(['id', 'patient_id'])
      .execute();
    const byPatient = new Map(rows.map((r) => [r.patient_id, r.id]));
    for (const v of booked) appointmentIds.set(v, byPatient.get(v.patient.id)!);
  }
  const queued = visits.filter((v) => v.status).sort((a, b) => +a.arrivedAt! - +b.arrivedAt!);
  await db
    .insertInto('queue_days')
    .values({ doctor_id: doctor.id, service_date: date, last_token: queued.length })
    .execute();
  if (queued.length === 0) return;
  await db
    .insertInto('queue_entries')
    .values(
      queued.map((v, i): Insertable<QueueEntriesTable> => ({
        doctor_id: doctor.id,
        service_date: date,
        token_number: i + 1,
        appointment_id: appointmentIds.get(v) ?? null,
        patient_id: v.slotAt ? v.patient.id : null,
        patient_name: v.patient.full_name,
        patient_phone: PHONE,
        reason: v.reason,
        status: v.status!,
        is_emergency: Boolean(v.emergencyReason),
        emergency_reason: v.emergencyReason ?? null,
        effective_at: v.effectiveAt,
        order_at: v.emergencyReason ? v.arrivedAt! : v.effectiveAt,
        checked_in_at: v.arrivedAt!,
        called_at: v.calledAt ?? null,
        started_at: v.startedAt ?? null,
        finished_at: v.finishedAt ?? null,
        announced_start_at: null,
      })),
    )
    .execute();
}

/**
 * Builds a clinic in full swing around the current time, so the demo works at any hour. Doctors get one-off
 * extra hours today to cover it. Near midnight fewer patients fit, because a queue belongs to one calendar day.
 */
async function seedToday(
  db: Db,
  now: Date,
  today: string,
  tz: string,
  doctors: Doctor[],
  patients: Patient[],
  arjun: Patient,
): Promise<void> {
  const midnight = toInstant(today, '00:00', tz);
  const lastMinute = toInstant(today, '23:59', tz);
  const later = (a: Date, b: Date) => (a > b ? a : b);
  const quarter = (d: Date) => new Date(Math.floor(+d / 900_000) * 900_000);
  const sessionStart = later(midnight, quarter(addMinutes(now, -150)));
  const sessionEnd = [quarter(addMinutes(now, 330)), lastMinute].sort((a, b) => +a - +b)[0]!;
  let next = 0;
  const person = () => patients[(next++ * 37) % patients.length]!;

  const scenes = [
    { seen: 6, current: 'in_consultation', waiting: 3, walkIns: 2, expected: 2 },
    { seen: 4, current: 'called', waiting: 2, walkIns: 1, expected: 2 },
    { seen: 3, current: null, waiting: 1, walkIns: 1, expected: 1 },
  ] as const;

  for (const [i, scene] of scenes.entries()) {
    const doctor = doctors[i]!;
    await db
      .insertInto('schedule_exceptions')
      .values({
        doctor_id: doctor.id,
        kind: 'extra',
        start_at: sessionStart,
        end_at: sessionEnd,
        reason: 'Demo session',
      })
      .execute();
    const slot = (k: number) =>
      addMinutes(new Date(Math.floor(+now / (doctor.slot * 60_000)) * doctor.slot * 60_000), k * doctor.slot);
    const visits: SeedVisit[] = [];

    let cursor = addMinutes(now, -8);
    for (let k = 0; k < scene.seen; k++) {
      const finishedAt = addMinutes(cursor, -1);
      const startedAt = addMinutes(finishedAt, -(doctor.mean + ((k * 5) % 7) - 3));
      if (startedAt < addMinutes(sessionStart, 2)) break;
      const arrivedAt = later(sessionStart, addMinutes(startedAt, -14 - k));
      visits.push({
        patient: person(),
        slotAt: null,
        status: 'completed',
        appointmentStatus: 'completed',
        reason: REASONS[k]!,
        arrivedAt,
        effectiveAt: arrivedAt,
        calledAt: addMinutes(startedAt, -1),
        startedAt,
        finishedAt,
      });
      cursor = startedAt;
    }
    const arrived = (minutesAgo: number) => later(midnight, addMinutes(now, -minutesAgo));
    if (scene.current) {
      const inRoom = scene.current === 'in_consultation';
      visits.push({
        patient: person(),
        slotAt: slot(0),
        status: scene.current,
        appointmentStatus: 'checked_in',
        reason: 'Follow-up',
        arrivedAt: arrived(25),
        effectiveAt: slot(0),
        calledAt: arrived(inRoom ? 6 : 1),
        startedAt: inRoom ? arrived(5) : null,
      });
    }
    for (let k = 0; k < scene.waiting; k++) {
      const slotAt = slot(k + 1);
      if (addMinutes(slotAt, doctor.slot) > sessionEnd) break;
      visits.push({
        patient: person(),
        slotAt,
        status: 'waiting',
        appointmentStatus: 'checked_in',
        reason: REASONS[k + 2]!,
        arrivedAt: arrived(12 - k * 3),
        effectiveAt: slotAt,
      });
    }
    for (let k = 0; k < scene.walkIns; k++) {
      const arrivedAt = arrived(9 - k * 5);
      visits.push({
        patient: person(),
        slotAt: null,
        status: 'waiting',
        appointmentStatus: 'checked_in',
        reason: k === 0 ? 'Fever' : 'Persistent cough',
        arrivedAt,
        effectiveAt: arrivedAt,
      });
    }
    // Not here yet: one late patient, the demo patient, and others later on.
    const coming: [Patient, Date][] = [];
    if (slot(-1) >= sessionStart) coming.push([person(), slot(-1)]);
    if (i === 0) coming.push([arjun, slot(scene.waiting + 1)]);
    for (let k = 0; k < scene.expected; k++) coming.push([person(), slot(scene.waiting + 2 + k)]);
    for (const [patient, slotAt] of coming) {
      if (addMinutes(slotAt, doctor.slot) > sessionEnd) continue;
      visits.push({
        patient,
        slotAt,
        status: null,
        appointmentStatus: 'booked',
        reason: 'Routine check-up',
        arrivedAt: null,
        effectiveAt: slotAt,
      });
    }
    await insertDay(db, doctor, today, visits, now);
  }
}
