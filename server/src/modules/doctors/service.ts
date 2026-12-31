import type {
  CreateDoctorBody,
  DaySlots,
  Doctor,
  DoctorCard,
  DoctorSchedule,
  ResetLink,
  UpdateDoctorBody,
  WeeklyRule,
} from '@queueless/shared';
import type { z } from 'zod';
import { audit } from '../../core/audit.ts';
import type { Op } from '../../core/context.ts';
import { conflict, forbidden, invalid, notFound } from '../../core/errors.ts';
import { publish } from '../../core/events.ts';
import { addDays, formatWhen, localDateOf, toInstant } from '../../core/time.ts';
import { createUser, updateUser } from '../accounts/service.ts';
import { notify } from '../notifications/service.ts';
import { getSettings } from '../settings/service.ts';
import * as repo from './repo.ts';
import { fits, minuteToTime, slotsOn, timeToMinute } from './slots.ts';

export async function getDoctor(op: Op, id: string, activeOnly = false): Promise<Doctor> {
  const [doctor] = await repo.listDoctors(op.db, { id, activeOnly });
  if (!doctor) throw notFound('That doctor');
  return doctor;
}

/** Reception may book right up to the slot. Patients must respect the minimum notice. */
const noticeFor = (op: Op, minutes: number): number =>
  op.actor.role === 'receptionist' || op.actor.role === 'admin' ? 0 : minutes;

export async function listDoctorCards(op: Op): Promise<DoctorCard[]> {
  const settings = await getSettings(op.db);
  const doctors = await repo.listDoctors(op.db, { activeOnly: true });
  const today = localDateOf(op.now, settings.timezone);
  const last = addDays(today, settings.maxDaysAhead);
  const nextSlots = new Map<string, string>();
  // A week at a time, because most doctors have a free slot soon and a month of bookings is a lot to load.
  for (let from = today; from <= last && nextSlots.size < doctors.length; from = addDays(from, 7)) {
    const to = [addDays(from, 6), last].sort()[0]!;
    const pending = doctors.filter((d) => !nextSlots.has(d.id));
    const calendars = await repo.loadCalendars(op.db, pending, from, to, settings.timezone);
    for (const { id } of pending) {
      for (let date = from; date <= to && !nextSlots.has(id); date = addDays(date, 1)) {
        const slots = slotsOn(calendars.get(id)!, date, settings.timezone, op.now, settings.minNoticeMinutes);
        const free = slots.find((s) => s.available);
        if (free) nextSlots.set(id, free.startAt.toISOString());
      }
    }
  }
  return doctors.map((doctor) => ({ ...doctor, nextSlot: nextSlots.get(doctor.id) ?? null }));
}

export async function listSlots(op: Op, doctorId: string, from: string | undefined, days: number): Promise<DaySlots[]> {
  const doctor = await getDoctor(op, doctorId, true);
  return (await listSlotsFor(op, [doctor], from, days)).get(doctorId)!;
}

/** The same for several doctors at once, with one set of queries. */
export async function listSlotsFor(
  op: Op,
  doctors: { id: string; slotMinutes: number }[],
  from: string | undefined,
  days: number,
): Promise<Map<string, DaySlots[]>> {
  const settings = await getSettings(op.db);
  const today = localDateOf(op.now, settings.timezone);
  const first = from && from > today ? from : today;
  const last = [addDays(first, days - 1), addDays(today, settings.maxDaysAhead)].sort()[0]!;
  const calendars = await repo.loadCalendars(op.db, doctors, first, last, settings.timezone);
  const notice = noticeFor(op, settings.minNoticeMinutes);
  const result = new Map<string, DaySlots[]>();
  for (const { id } of doctors) {
    const list: DaySlots[] = [];
    for (let date = first; date <= last; date = addDays(date, 1)) {
      const slots = slotsOn(calendars.get(id)!, date, settings.timezone, op.now, notice);
      list.push({ date, slots: slots.map((s) => ({ startAt: s.startAt.toISOString(), available: s.available })) });
    }
    result.set(id, list);
  }
  return result;
}

/** Checks that a requested time is a real, free slot. Call it while holding the doctor lock. */
export async function requireFreeSlot(
  op: Op,
  doctorId: string,
  startAt: Date,
  ignoreAppointment?: string,
): Promise<{ startAt: Date; endAt: Date; date: string }> {
  const settings = await getSettings(op.db);
  const doctor = await getDoctor(op, doctorId, true);
  const date = localDateOf(startAt, settings.timezone);
  if (date > addDays(localDateOf(op.now, settings.timezone), settings.maxDaysAhead)) {
    throw invalid('too_far_ahead', `You can book up to ${settings.maxDaysAhead} days ahead.`);
  }
  const calendars = await repo.loadCalendars(op.db, [doctor], date, date, settings.timezone, ignoreAppointment);
  const calendar = calendars.get(doctorId)!;
  const slot = slotsOn(calendar, date, settings.timezone, op.now, noticeFor(op, settings.minNoticeMinutes)).find(
    (s) => +s.startAt === +startAt,
  );
  if (!slot) throw invalid('slot_unavailable', 'The doctor is not available at that time. Please choose another slot.');
  if (!slot.available) throw conflict('slot_taken', 'That slot has just been taken. Please choose another.');
  return { startAt: slot.startAt, endAt: slot.endAt, date };
}

export async function createDoctor(
  op: Op,
  input: z.output<typeof CreateDoctorBody>,
): Promise<{ doctor: Doctor; resetLink: ResetLink }> {
  const { user, resetLink } = await createUser(op, { ...input, role: 'doctor' });
  await op.db
    .insertInto('doctors')
    .values({
      id: user.id,
      specialty: input.specialty,
      bio: input.bio,
      room: input.room,
      token_prefix: input.tokenPrefix,
      slot_minutes: input.slotMinutes,
      fee_inr: input.feeInr,
    })
    .execute();
  return { doctor: await getDoctor(op, user.id), resetLink };
}

export async function updateDoctor(op: Op, id: string, input: z.output<typeof UpdateDoctorBody>): Promise<Doctor> {
  if (!(await repo.lockDoctor(op.db, id))) throw notFound('That doctor');
  await updateUser(op, id, { fullName: input.fullName, isActive: input.isActive });
  await op.db
    .updateTable('doctors')
    .set({
      specialty: input.specialty,
      bio: input.bio,
      room: input.room,
      token_prefix: input.tokenPrefix,
      slot_minutes: input.slotMinutes,
      fee_inr: input.feeInr,
    })
    .where('id', '=', id)
    .execute();
  await audit(op, { action: 'doctor.updated', entityType: 'doctor', entityId: id });
  return getDoctor(op, id);
}

function requireOwnSchedule(op: Op, doctorId: string): void {
  if (op.actor.role !== 'admin' && op.actor.id !== doctorId) throw forbidden('You can only change your own schedule.');
}

export async function getSchedule(op: Op, doctorId: string): Promise<DoctorSchedule> {
  requireOwnSchedule(op, doctorId);
  await getDoctor(op, doctorId);
  const rules = await op.db
    .selectFrom('availability_rules')
    .selectAll()
    .where('doctor_id', '=', doctorId)
    .orderBy('weekday')
    .orderBy('start_minute')
    .execute();
  const exceptions = await op.db
    .selectFrom('schedule_exceptions')
    .selectAll()
    .where('doctor_id', '=', doctorId)
    .where('end_at', '>', op.now)
    .orderBy('start_at')
    .execute();
  return {
    rules: rules.map((r) => ({
      weekday: r.weekday,
      start: minuteToTime(r.start_minute),
      end: minuteToTime(r.end_minute),
    })),
    exceptions: exceptions.map((e) => ({
      id: e.id,
      kind: e.kind,
      startAt: e.start_at.toISOString(),
      endAt: e.end_at.toISOString(),
      reason: e.reason,
    })),
  };
}

/**
 * After a schedule change, finds bookings that no longer fit. Without confirmation the whole change is refused
 * with the list. With it, those bookings are flagged for reception. Nothing is ever cancelled silently.
 */
async function reconcileBookings(op: Op, doctorId: string, confirm: boolean): Promise<void> {
  const { timezone } = await getSettings(op.db);
  const doctor = await getDoctor(op, doctorId);
  const upcoming = await op.db
    .selectFrom('appointments')
    .innerJoin('users', 'users.id', 'appointments.patient_id')
    .select([
      'appointments.id',
      'patient_id',
      'users.full_name',
      'service_date',
      'start_at',
      'end_at',
      'needs_reschedule',
    ])
    .where('doctor_id', '=', doctorId)
    .where('status', '=', 'booked')
    .where('start_at', '>', op.now)
    .orderBy('start_at')
    .execute();
  if (upcoming.length === 0) return;
  const calendars = await repo.loadCalendars(
    op.db,
    [doctor],
    upcoming[0]!.service_date,
    upcoming.at(-1)!.service_date,
    timezone,
  );
  const fitting = (a: (typeof upcoming)[number]) =>
    fits(calendars.get(doctorId)!, { startAt: a.start_at, endAt: a.end_at, date: a.service_date }, timezone);

  const newlyBroken = upcoming.filter((a) => !a.needs_reschedule && !fitting(a));
  if (newlyBroken.length > 0 && !confirm) {
    throw conflict(
      'bookings_affected',
      `${newlyBroken.length} booked ${newlyBroken.length === 1 ? 'visit falls' : 'visits fall'} outside the new hours.`,
      newlyBroken.map((a) => ({ id: a.id, patientName: a.full_name, startAt: a.start_at.toISOString() })),
    );
  }
  const changed = [...newlyBroken, ...upcoming.filter((a) => a.needs_reschedule && fitting(a))];
  await notify(
    op,
    newlyBroken.map((a) => ({
      userId: a.patient_id,
      kind: 'schedule_conflict' as const,
      title: 'Please move your visit',
      body: `${doctor.fullName}’s hours changed and no longer cover ${formatWhen(a.start_at, timezone)}.`,
      dedupeKey: `conflict:${a.id}:${op.now.getTime()}`,
    })),
  );
  for (const a of changed) {
    await op.db
      .updateTable('appointments')
      .set({ needs_reschedule: !a.needs_reschedule, updated_at: op.now })
      .where('id', '=', a.id)
      .execute();
    await audit(op, {
      action: a.needs_reschedule ? 'appointment.reschedule_cleared' : 'appointment.reschedule_needed',
      entityType: 'appointment',
      entityId: a.id,
    });
  }
}

const announce = (op: Op, doctorId: string) => publish(op.db, { event: { type: 'appointments', doctorId } });

export async function setWeeklyRules(
  op: Op,
  doctorId: string,
  rules: WeeklyRule[],
  confirm: boolean,
): Promise<DoctorSchedule> {
  requireOwnSchedule(op, doctorId);
  if (!(await repo.lockDoctor(op.db, doctorId))) throw notFound('That doctor');
  await op.db.deleteFrom('availability_rules').where('doctor_id', '=', doctorId).execute();
  if (rules.length > 0) {
    await op.db
      .insertInto('availability_rules')
      .values(
        rules.map((r) => ({
          doctor_id: doctorId,
          weekday: r.weekday,
          start_minute: timeToMinute(r.start),
          end_minute: timeToMinute(r.end),
        })),
      )
      .execute();
  }
  await reconcileBookings(op, doctorId, confirm);
  await audit(op, { action: 'schedule.weekly_updated', entityType: 'schedule', entityId: doctorId });
  await announce(op, doctorId);
  return getSchedule(op, doctorId);
}

export async function addException(
  op: Op,
  doctorId: string,
  input: { kind: 'off' | 'extra'; date: string; start: string; end: string; reason: string; confirm: boolean },
): Promise<DoctorSchedule> {
  requireOwnSchedule(op, doctorId);
  if (!(await repo.lockDoctor(op.db, doctorId))) throw notFound('That doctor');
  const { timezone } = await getSettings(op.db);
  const startAt = toInstant(input.date, input.start, timezone);
  const endAt = toInstant(input.date, input.end, timezone);
  if (endAt <= op.now) throw invalid('in_past', 'Choose a time that has not passed.');
  // The clocks skip an hour on one night a year in some places.
  if (endAt <= startAt)
    throw invalid('no_such_time', 'That time does not exist on this day, because the clocks change.');
  await op.db
    .insertInto('schedule_exceptions')
    .values({ doctor_id: doctorId, kind: input.kind, start_at: startAt, end_at: endAt, reason: input.reason })
    .execute();
  await reconcileBookings(op, doctorId, input.confirm);
  await audit(op, {
    action: input.kind === 'off' ? 'schedule.break_added' : 'schedule.extra_hours_added',
    entityType: 'schedule',
    entityId: doctorId,
    details: { startAt: startAt.toISOString(), endAt: endAt.toISOString() },
  });
  await announce(op, doctorId);
  return getSchedule(op, doctorId);
}

export async function removeException(op: Op, doctorId: string, id: string, confirm: boolean): Promise<DoctorSchedule> {
  requireOwnSchedule(op, doctorId);
  if (!(await repo.lockDoctor(op.db, doctorId))) throw notFound('That doctor');
  const removed = await op.db
    .deleteFrom('schedule_exceptions')
    .where('id', '=', id)
    .where('doctor_id', '=', doctorId)
    .returning('kind')
    .executeTakeFirst();
  if (!removed) throw notFound('That schedule entry');
  await reconcileBookings(op, doctorId, confirm);
  await audit(op, {
    action: 'schedule.exception_removed',
    entityType: 'schedule',
    entityId: doctorId,
    details: { kind: removed.kind },
  });
  await announce(op, doctorId);
  return getSchedule(op, doctorId);
}
