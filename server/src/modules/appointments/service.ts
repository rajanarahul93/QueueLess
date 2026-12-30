import { APPOINTMENT_TRANSITIONS, canTransition, type Appointment, type AppointmentStatus } from '@queueless/shared';
import { sql } from 'kysely';
import { audit } from '../../core/audit.ts';
import type { Op } from '../../core/context.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { publish } from '../../core/events.ts';
import { formatWhen, minutesBetween } from '../../core/time.ts';
import { lockDoctor } from '../doctors/repo.ts';
import { requireFreeSlot } from '../doctors/service.ts';
import { notify } from '../notifications/service.ts';
import { getSettings } from '../settings/service.ts';
import * as repo from './repo.ts';

const isStaff = (op: Op) => op.actor.role === 'receptionist' || op.actor.role === 'admin';
const announce = (op: Op, doctorId: string) => publish(op.db, { event: { type: 'appointments', doctorId } });

/** The only function that changes an appointment's status. */
export async function setAppointmentStatus(
  op: Op,
  id: string,
  from: AppointmentStatus,
  to: AppointmentStatus,
): Promise<void> {
  if (!canTransition(APPOINTMENT_TRANSITIONS, from, to)) {
    throw conflict(
      'invalid_transition',
      `This visit is already ${from.replace('_', ' ')}, so that is no longer possible.`,
    );
  }
  const updated = await op.db
    .updateTable('appointments')
    .set({ status: to, updated_at: op.now })
    .where('id', '=', id)
    .where('status', '=', from)
    .executeTakeFirst();
  if (updated.numUpdatedRows !== 1n)
    throw conflict('stale', 'This visit has just changed. Please refresh and try again.');
  await audit(op, { action: `appointment.${to}`, entityType: 'appointment', entityId: id, from, to });
}

export async function book(
  op: Op,
  input: { doctorId: string; startAt: string; reason: string },
  patientId: string,
): Promise<Appointment> {
  // Locks are always taken patient first, then doctor, so two bookings cannot deadlock.
  const patient = await op.db
    .selectFrom('users')
    .select('id')
    .where('id', '=', patientId)
    .where('role', '=', 'patient')
    .where('is_active', '=', true)
    .forNoKeyUpdate()
    .executeTakeFirst();
  if (!patient) throw notFound('That patient');
  if (!(await lockDoctor(op.db, input.doctorId))) throw notFound('That doctor');

  const slot = await requireFreeSlot(op, input.doctorId, new Date(input.startAt));
  const { maxUpcoming } = await getSettings(op.db);
  const { upcoming } = await op.db
    .selectFrom('appointments')
    .select(sql<number>`count(*)::int`.as('upcoming'))
    .where('patient_id', '=', patientId)
    .where('status', '=', 'booked')
    .where('start_at', '>', op.now)
    .executeTakeFirstOrThrow();
  if (upcoming >= maxUpcoming) {
    throw conflict('booking_limit', `You can have up to ${maxUpcoming} upcoming visits. Cancel one to book another.`);
  }
  const { id } = await op.db
    .insertInto('appointments')
    .values({
      doctor_id: input.doctorId,
      patient_id: patientId,
      service_date: slot.date,
      start_at: slot.startAt,
      end_at: slot.endAt,
      status: 'booked',
      reason: input.reason,
      created_at: op.now,
      updated_at: op.now,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await audit(op, {
    action: 'appointment.booked',
    entityType: 'appointment',
    entityId: id,
    to: 'booked',
    details: { startAt: slot.startAt.toISOString() },
  });
  await announce(op, input.doctorId);
  return (await repo.getAppointment(op.db, id))!;
}

/** Patients are told when staff change their visit, but not about their own changes. */
async function tellPatient(op: Op, appointment: Appointment, kind: 'cancelled' | 'rescheduled'): Promise<void> {
  if (!isStaff(op)) return;
  const when = formatWhen(new Date(appointment.startAt), (await getSettings(op.db)).timezone);
  await notify(op, [
    {
      userId: appointment.patientId,
      kind,
      title: kind === 'cancelled' ? 'Your visit was cancelled' : 'Your visit was moved',
      body:
        kind === 'cancelled'
          ? `The clinic cancelled your visit with ${appointment.doctorName} on ${when}.`
          : `Your visit with ${appointment.doctorName} is now on ${when}.`,
      dedupeKey: `${kind}:${appointment.id}:${op.now.getTime()}`,
    },
  ]);
}

/** Loads an appointment the actor may change. Someone else's looks the same as one that does not exist. */
async function requireChangeable(op: Op, id: string) {
  const appointment = await repo.lockAppointment(op.db, id);
  if (!appointment || (!isStaff(op) && appointment.patient_id !== op.actor.id)) throw notFound('That visit');
  if (appointment.status !== 'booked') {
    throw conflict(
      'invalid_transition',
      `This visit is already ${appointment.status.replace('_', ' ')}, so it cannot be changed.`,
    );
  }
  const { cancelCutoffMinutes, phone } = await getSettings(op.db);
  // If the clinic changed its hours, the patient is not held to the cutoff.
  const late = minutesBetween(op.now, appointment.start_at) < cancelCutoffMinutes;
  if (late && !isStaff(op) && !appointment.needs_reschedule) {
    throw invalid(
      'past_cutoff',
      `Visits can be changed online up to ${cancelCutoffMinutes} minutes before. Please call reception on ${phone}.`,
    );
  }
  return appointment;
}

export async function cancel(op: Op, id: string): Promise<Appointment> {
  const appointment = await requireChangeable(op, id);
  await setAppointmentStatus(op, id, appointment.status, 'cancelled');
  await announce(op, appointment.doctor_id);
  const updated = (await repo.getAppointment(op.db, id))!;
  await tellPatient(op, updated, 'cancelled');
  return updated;
}

export async function reschedule(op: Op, id: string, startAt: string): Promise<Appointment> {
  const found = await op.db.selectFrom('appointments').select('doctor_id').where('id', '=', id).executeTakeFirst();
  if (!found) throw notFound('That visit');
  await lockDoctor(op.db, found.doctor_id);
  const appointment = await requireChangeable(op, id);
  const slot = await requireFreeSlot(op, appointment.doctor_id, new Date(startAt), id);
  await op.db
    .updateTable('appointments')
    .set({
      start_at: slot.startAt,
      end_at: slot.endAt,
      service_date: slot.date,
      needs_reschedule: false,
      updated_at: op.now,
    })
    .where('id', '=', id)
    .execute();
  await audit(op, {
    action: 'appointment.rescheduled',
    entityType: 'appointment',
    entityId: id,
    details: { from: appointment.start_at.toISOString(), to: slot.startAt.toISOString() },
  });
  await announce(op, appointment.doctor_id);
  const updated = (await repo.getAppointment(op.db, id))!;
  await tellPatient(op, updated, 'rescheduled');
  return updated;
}
