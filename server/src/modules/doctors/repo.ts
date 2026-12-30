import type { Doctor } from '@queueless/shared';
import type { Db } from '../../db/types.ts';
import { localDateOf } from '../../core/time.ts';
import type { Calendar } from './slots.ts';

export async function listDoctors(db: Db, filter: { activeOnly: boolean; id?: string }): Promise<Doctor[]> {
  let query = db
    .selectFrom('doctors')
    .innerJoin('users', 'users.id', 'doctors.id')
    .selectAll('doctors')
    .select(['users.full_name', 'users.is_active'])
    .orderBy('users.full_name');
  if (filter.activeOnly) query = query.where('users.is_active', '=', true);
  if (filter.id) query = query.where('doctors.id', '=', filter.id);
  return (await query.execute()).map((row) => ({
    id: row.id,
    fullName: row.full_name,
    specialty: row.specialty,
    bio: row.bio,
    room: row.room,
    tokenPrefix: row.token_prefix,
    slotMinutes: row.slot_minutes,
    feeInr: row.fee_inr,
    isActive: row.is_active,
  }));
}

/**
 * Serialises everything that changes one doctor's calendar. The exclusion constraint alone would still stop
 * a double booking, but queueing here avoids deadlocks and stops a break being added while a slot is booked.
 */
export const lockDoctor = (db: Db, doctorId: string) =>
  db.selectFrom('doctors').select('id').where('id', '=', doctorId).forNoKeyUpdate().executeTakeFirst();

export async function loadCalendars(
  db: Db,
  doctors: { id: string; slotMinutes: number }[],
  from: string,
  to: string,
  tz: string,
  ignoreAppointment?: string,
): Promise<Map<string, Calendar>> {
  const calendars = new Map<string, Calendar>(
    doctors.map((d) => [d.id, { slotMinutes: d.slotMinutes, rules: [], off: [], extra: [], booked: [] }]),
  );
  if (doctors.length === 0) return calendars;
  const ids = [...calendars.keys()];
  const rules = await db.selectFrom('availability_rules').selectAll().where('doctor_id', 'in', ids).execute();
  for (const r of rules) {
    calendars
      .get(r.doctor_id)!
      .rules.push({ weekday: r.weekday, startMinute: r.start_minute, endMinute: r.end_minute });
  }
  // One day either side covers any timezone offset.
  const exceptions = await db
    .selectFrom('schedule_exceptions')
    .selectAll()
    .where('doctor_id', 'in', ids)
    .where('end_at', '>', new Date(Date.parse(from) - 86_400_000))
    .where('start_at', '<', new Date(Date.parse(to) + 2 * 86_400_000))
    .execute();
  for (const e of exceptions) {
    const calendar = calendars.get(e.doctor_id)!;
    const interval = { startAt: e.start_at, endAt: e.end_at };
    if (e.kind === 'off') calendar.off.push(interval);
    else calendar.extra.push({ ...interval, date: localDateOf(e.start_at, tz) });
  }
  let booked = db
    .selectFrom('appointments')
    .select(['doctor_id', 'start_at', 'end_at'])
    .where('doctor_id', 'in', ids)
    .where('service_date', '>=', from)
    .where('service_date', '<=', to)
    .where('status', 'in', ['booked', 'checked_in', 'completed']);
  if (ignoreAppointment) booked = booked.where('id', '!=', ignoreAppointment);
  for (const a of await booked.execute()) {
    calendars.get(a.doctor_id)!.booked.push({ startAt: a.start_at, endAt: a.end_at });
  }
  return calendars;
}
