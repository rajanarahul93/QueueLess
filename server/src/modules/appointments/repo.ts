import type { Appointment } from '@queueless/shared';
import type { Db } from '../../db/types.ts';

const base = (db: Db) =>
  db
    .selectFrom('appointments as a')
    .innerJoin('doctors as d', 'd.id', 'a.doctor_id')
    .innerJoin('users as du', 'du.id', 'a.doctor_id')
    .innerJoin('users as pu', 'pu.id', 'a.patient_id')
    .leftJoin('queue_entries as q', 'q.appointment_id', 'a.id')
    .selectAll('a')
    .select([
      'd.specialty',
      'd.room',
      'q.id as queue_entry_id',
      'du.full_name as doctor_name',
      'pu.full_name as patient_name',
      'pu.phone as patient_phone',
    ]);

type Row = Awaited<ReturnType<ReturnType<typeof base>['execute']>>[number];

const toAppointment = (row: Row): Appointment => ({
  id: row.id,
  doctorId: row.doctor_id,
  doctorName: row.doctor_name,
  specialty: row.specialty,
  room: row.room,
  patientId: row.patient_id,
  patientName: row.patient_name,
  patientPhone: row.patient_phone,
  startAt: row.start_at.toISOString(),
  endAt: row.end_at.toISOString(),
  serviceDate: row.service_date,
  status: row.status,
  reason: row.reason,
  needsReschedule: row.needs_reschedule,
  queueEntryId: row.queue_entry_id,
});

export async function getAppointment(db: Db, id: string): Promise<Appointment | undefined> {
  const row = await base(db).where('a.id', '=', id).executeTakeFirst();
  return row && toAppointment(row);
}

export async function listAppointments(
  db: Db,
  filter: { patientId?: string; doctorId?: string; date?: string; needsRescheduleAfter?: Date; bookedOnly?: boolean },
): Promise<Appointment[]> {
  // One day is already bounded by doctors and slots, and cutting it short would hide patients from reception.
  let query = base(db).limit(filter.date ? 5000 : 200);
  if (filter.patientId) query = query.where('a.patient_id', '=', filter.patientId);
  if (filter.doctorId) query = query.where('a.doctor_id', '=', filter.doctorId);
  if (filter.date) query = query.where('a.service_date', '=', filter.date);
  if (filter.bookedOnly) query = query.where('a.status', '=', 'booked');
  if (filter.needsRescheduleAfter) {
    query = query
      .where('a.needs_reschedule', '=', true)
      .where('a.status', '=', 'booked')
      .where('a.start_at', '>', filter.needsRescheduleAfter);
  }
  query = filter.patientId ? query.orderBy('a.start_at', 'desc') : query.orderBy('a.start_at');
  return (await query.execute()).map(toAppointment);
}

export const lockAppointment = (db: Db, id: string) =>
  db.selectFrom('appointments').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
