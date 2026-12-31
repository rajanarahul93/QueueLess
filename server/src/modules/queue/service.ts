import {
  canTransition,
  QUEUE_TRANSITIONS,
  type DoctorQueue,
  type QueueEntry,
  type QueueStatus,
  type Tracking,
  type TrackingLink,
  type WalkInResult,
} from '@queueless/shared';
import type { Updateable } from 'kysely';
import { audit } from '../../core/audit.ts';
import type { Op } from '../../core/context.ts';
import { sign, verifySignature } from '../../core/crypto.ts';
import { conflict, forbidden, invalid, notFound } from '../../core/errors.ts';
import { publish } from '../../core/events.ts';
import { qrDataUrl } from '../../core/qr.ts';
import { addMinutes, localDateOf } from '../../core/time.ts';
import type { QueueEntriesTable } from '../../db/types.ts';
import { listAppointments, lockAppointment } from '../appointments/repo.ts';
import { setAppointmentStatus } from '../appointments/service.ts';
import { listDoctors } from '../doctors/repo.ts';
import { addEstimates } from '../estimates/service.ts';
import { notifyQueue } from '../notifications/service.ts';
import { getSettings } from '../settings/service.ts';
import * as repo from './repo.ts';
import { compareQueue, effectiveTime, reorder } from './rules.ts';

const isReception = (op: Op) => op.actor.role === 'receptionist';

export async function today(op: Op): Promise<string> {
  return localDateOf(op.now, (await getSettings(op.db)).timezone);
}

/**
 * Every queue change goes through here. Holding the day's lock means two staff members can never act on
 * the same queue at once, and the version bump tells every screen that something changed.
 */
async function changeQueue<T>(
  op: Op,
  doctorId: string,
  run: (day: { date: string; lastToken: number }) => Promise<T>,
): Promise<T> {
  const date = await today(op);
  const day = await repo.lockDay(op.db, doctorId, date);
  const result = await run({ date, lastToken: day.last_token });
  const version = await repo.bumpVersion(op.db, doctorId, date);
  await tellPatients(op, doctorId);
  await publish(op.db, { event: { type: 'queue', doctorId, version } });
  return result;
}

async function tellPatients(op: Op, doctorId: string): Promise<void> {
  const [queue] = await getQueues(op, doctorId);
  if (queue) await notifyQueue(op, queue, (await getSettings(op.db)).timezone);
}

/** Rechecks estimates without a queue change. Called by the once-a-minute job. */
export async function refreshNotifications(op: Op, doctorId: string): Promise<void> {
  await repo.lockDay(op.db, doctorId, await today(op));
  await tellPatients(op, doctorId);
}

/** Loads today's entry for a change, checking that this doctor or a receptionist may touch it. */
async function changeEntry(
  op: Op,
  id: string,
  run: (entry: repo.EntryRow, waiting: repo.EntryRow[]) => Promise<void>,
): Promise<QueueEntry> {
  const found = await repo.findEntry(op.db, id);
  if (!found) throw notFound('That queue entry');
  if (!isReception(op) && op.actor.id !== found.doctor_id) throw forbidden();
  return changeQueue(op, found.doctor_id, async ({ date }) => {
    if (found.service_date !== date) throw invalid('not_today', 'Only today’s queue can be changed.');
    const waiting = await waitingEntries(op, found.doctor_id, date);
    // Read again now that the queue is locked.
    const entry = (await repo.findEntry(op.db, id))!;
    await run(entry, waiting);
    return repo.toEntry((await repo.findEntry(op.db, id))!);
  });
}

async function waitingEntries(op: Op, doctorId: string, date: string): Promise<repo.EntryRow[]> {
  const rows = await repo.listEntries(op.db, date, [doctorId]);
  return sortWaiting(rows);
}
const sortWaiting = (rows: repo.EntryRow[]) =>
  rows.filter((e) => e.status === 'waiting').sort((a, b) => compareQueue(repo.toOrderable(a), repo.toOrderable(b)));

/** The only function that changes a queue entry's status. */
async function transition(
  op: Op,
  entry: repo.EntryRow,
  to: QueueStatus,
  patch: Updateable<QueueEntriesTable> = {},
  details: Record<string, unknown> = {},
): Promise<void> {
  if (!canTransition(QUEUE_TRANSITIONS, entry.status, to)) {
    throw conflict(
      'invalid_transition',
      `This patient is already ${entry.status.replaceAll('_', ' ')}. The screen has been updated.`,
    );
  }
  await op.db
    .updateTable('queue_entries')
    .set({ status: to, ...patch })
    .where('id', '=', entry.id)
    .execute();
  await audit(op, {
    action: `queue.${to}`,
    entityType: 'queue_entry',
    entityId: entry.id,
    from: entry.status,
    to,
    details,
  });
}

async function addEntry(
  op: Op,
  day: { date: string; lastToken: number },
  input: Pick<
    QueueEntriesTable,
    'doctor_id' | 'appointment_id' | 'patient_id' | 'patient_name' | 'patient_phone' | 'reason' | 'effective_at'
  >,
): Promise<string> {
  const token = day.lastToken + 1;
  await op.db
    .updateTable('queue_days')
    .set({ last_token: token })
    .where('doctor_id', '=', input.doctor_id)
    .where('service_date', '=', day.date)
    .execute();
  const { id } = await op.db
    .insertInto('queue_entries')
    .values({
      ...input,
      service_date: day.date,
      token_number: token,
      status: 'waiting',
      order_at: input.effective_at,
      checked_in_at: op.now,
      emergency_reason: null,
      called_at: null,
      started_at: null,
      finished_at: null,
      announced_start_at: null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await audit(op, {
    action: 'queue.waiting',
    entityType: 'queue_entry',
    entityId: id,
    to: 'waiting',
    details: { kind: input.appointment_id ? 'appointment' : 'walk_in' },
  });
  return id;
}

/**
 * Nobody may join the queue of a doctor who is being switched off, because that queue is no longer shown.
 * Taken before the queue lock and any visit, the same order as a schedule change, so the two cannot deadlock.
 */
async function requireActiveDoctor(op: Op, doctorId: string): Promise<void> {
  await op.db.selectFrom('doctors').select('id').where('id', '=', doctorId).forShare().execute();
  const [doctor] = await listDoctors(op.db, { id: doctorId, activeOnly: true });
  if (!doctor) throw notFound('That doctor');
}

/** Turns a booking into a place in the queue. The caller has already checked who is allowed to do this. */
export async function checkIn(op: Op, appointmentId: string): Promise<QueueEntry> {
  const found = await op.db
    .selectFrom('appointments')
    .select('doctor_id')
    .where('id', '=', appointmentId)
    .executeTakeFirst();
  if (!found) throw notFound('That visit');
  await requireActiveDoctor(op, found.doctor_id);
  return changeQueue(op, found.doctor_id, async (day) => {
    const settings = await getSettings(op.db);
    const appointment = (await lockAppointment(op.db, appointmentId))!;
    if (!isReception(op) && appointment.patient_id !== op.actor.id) throw notFound('That visit');
    if (appointment.service_date !== day.date)
      throw invalid('not_today', 'You can only check in on the day of the visit.');
    if (appointment.status === 'no_show' && !isReception(op)) {
      throw conflict('missed', 'This visit was marked as missed. Please speak to reception.');
    }
    if (!isReception(op) && op.now < addMinutes(appointment.start_at, -settings.checkinOpensMinutes)) {
      throw invalid('too_early', `Check-in opens ${settings.checkinOpensMinutes} minutes before your visit.`);
    }
    const previous = await op.db
      .selectFrom('queue_entries')
      .select('id')
      .where('appointment_id', '=', appointmentId)
      .executeTakeFirst();
    await setAppointmentStatus(op, appointmentId, appointment.status, 'checked_in');
    if (previous) {
      await restoreEntry(op, (await repo.findEntry(op.db, previous.id))!);
      return repo.toEntry((await repo.findEntry(op.db, previous.id))!);
    }
    const patient = await op.db
      .selectFrom('users')
      .selectAll()
      .where('id', '=', appointment.patient_id)
      .executeTakeFirstOrThrow();
    const id = await addEntry(op, day, {
      doctor_id: appointment.doctor_id,
      appointment_id: appointmentId,
      patient_id: patient.id,
      patient_name: patient.full_name,
      patient_phone: patient.phone,
      reason: appointment.reason,
      effective_at: effectiveTime({
        slotAt: appointment.start_at,
        arrivedAt: op.now,
        graceMinutes: settings.graceMinutes,
      }),
    });
    return repo.toEntry((await repo.findEntry(op.db, id))!);
  });
}

/** A returning no-show rejoins by the time they came back, not by their old place. */
const restoreEntry = (op: Op, entry: repo.EntryRow) =>
  transition(op, entry, 'waiting', { effective_at: op.now, order_at: op.now, called_at: null, moved_manually: false });

export async function addWalkIn(
  op: Op,
  input: { doctorId: string; patientName: string; patientPhone: string; reason: string; emergencyReason: string },
): Promise<WalkInResult> {
  await requireActiveDoctor(op, input.doctorId);
  const entry = await changeQueue(op, input.doctorId, async (day) => {
    const id = await addEntry(op, day, {
      doctor_id: input.doctorId,
      appointment_id: null,
      patient_id: null,
      patient_name: input.patientName,
      patient_phone: input.patientPhone || null,
      reason: input.reason,
      effective_at: effectiveTime({ slotAt: null, arrivedAt: op.now, graceMinutes: 0 }),
    });
    if (input.emergencyReason) await flagEmergency(op, id, true, input.emergencyReason);
    return repo.toEntry((await repo.findEntry(op.db, id))!);
  });
  return { entry, tracking: await trackingLink(op, entry.id) };
}

async function flagEmergency(op: Op, id: string, isEmergency: boolean, reason: string): Promise<void> {
  const entry = (await repo.findEntry(op.db, id))!;
  await op.db
    .updateTable('queue_entries')
    .set({
      is_emergency: isEmergency,
      emergency_reason: isEmergency ? reason : null,
      // Emergencies are ordered among themselves by when they were raised.
      order_at: isEmergency ? op.now : entry.effective_at,
      moved_manually: false,
    })
    .where('id', '=', id)
    .execute();
  await audit(op, {
    action: isEmergency ? 'queue.emergency_raised' : 'queue.emergency_cleared',
    entityType: 'queue_entry',
    entityId: id,
    details: { reason },
  });
}

export const setEmergency = (op: Op, id: string, isEmergency: boolean, reason: string) =>
  changeEntry(op, id, async (entry) => {
    if (entry.status !== 'waiting') throw conflict('not_waiting', 'Only a waiting patient can be changed.');
    if (entry.is_emergency !== isEmergency) await flagEmergency(op, id, isEmergency, reason);
  });

export const move = (op: Op, id: string, beforeId: string | null, reason: string) =>
  changeEntry(op, id, async (entry, waiting) => {
    if (entry.status !== 'waiting') throw conflict('not_waiting', 'Only a waiting patient can be moved.');
    await applyOrder(op, reorder(waiting.map(repo.toOrderable), id, beforeId));
    await op.db.updateTable('queue_entries').set({ moved_manually: true }).where('id', '=', id).execute();
    await audit(op, { action: 'queue.moved', entityType: 'queue_entry', entityId: id, details: { reason } });
  });

async function applyOrder(op: Op, changes: ReturnType<typeof reorder>): Promise<void> {
  if (changes === 'not_found') throw conflict('stale', 'The queue has just changed. Please check it and try again.');
  if (changes === 'different_group')
    throw invalid('emergency_order', 'Emergencies always come first. Clear the emergency to move this patient.');
  for (const change of changes) {
    await op.db.updateTable('queue_entries').set({ order_at: change.orderAt }).where('id', '=', change.id).execute();
  }
}

function requireOwnQueue(op: Op, doctorId: string): void {
  if (op.actor.role !== 'doctor' || op.actor.id !== doctorId) throw forbidden('Only the doctor can do this.');
}

export async function callNext(op: Op, doctorId: string): Promise<QueueEntry> {
  requireOwnQueue(op, doctorId);
  return changeQueue(op, doctorId, async ({ date }) => {
    const rows = await repo.listEntries(op.db, date, [doctorId]);
    const active = rows.find((e) => e.status === 'called' || e.status === 'in_consultation');
    if (active) {
      throw conflict(
        'doctor_busy',
        `Finish with ${repo.formatToken(active.token_prefix, active.token_number)} before calling the next patient.`,
      );
    }
    // Only checked-in patients have a queue entry, so nobody else can be called.
    const next = sortWaiting(rows)[0];
    if (!next) throw conflict('queue_empty', 'Nobody is waiting.');
    await transition(op, next, 'called', { called_at: op.now });
    return repo.toEntry((await repo.findEntry(op.db, next.id))!);
  });
}

export const startConsultation = (op: Op, id: string) =>
  changeEntry(op, id, async (entry) => {
    requireOwnQueue(op, entry.doctor_id);
    await transition(op, entry, 'in_consultation', { started_at: op.now });
  });

export const finishConsultation = (op: Op, id: string) =>
  changeEntry(op, id, async (entry) => {
    requireOwnQueue(op, entry.doctor_id);
    await transition(op, entry, 'completed', { finished_at: op.now });
    if (entry.appointment_id) await setAppointmentStatus(op, entry.appointment_id, 'checked_in', 'completed');
  });

/** The called patient is briefly away. They go behind the next patient, so the doctor can carry on. */
export const returnToQueue = (op: Op, id: string) =>
  changeEntry(op, id, async (entry, waiting) => {
    await transition(op, entry, 'waiting', { called_at: null });
    const list = [entry, ...waiting].map(repo.toOrderable).sort(compareQueue);
    const group = list.filter((e) => e.isEmergency === entry.is_emergency && e.id !== id);
    if (group.length > 0) await applyOrder(op, reorder(list, id, group[1]?.id ?? null));
  });

export const markNoShow = (op: Op, id: string) =>
  changeEntry(op, id, async (entry) => {
    await transition(op, entry, 'no_show');
    if (entry.appointment_id) await setAppointmentStatus(op, entry.appointment_id, 'checked_in', 'no_show');
  });

/** The patient told reception they are leaving, which is different from not turning up. */
export const markLeft = (op: Op, id: string) =>
  changeEntry(op, id, async (entry) => {
    await transition(op, entry, 'left');
    if (entry.appointment_id) await setAppointmentStatus(op, entry.appointment_id, 'checked_in', 'cancelled');
  });

export const restore = (op: Op, id: string) =>
  changeEntry(op, id, async (entry) => {
    await restoreEntry(op, entry);
    if (entry.appointment_id) await setAppointmentStatus(op, entry.appointment_id, 'no_show', 'checked_in');
  });

/** For a booked patient who never checked in. */
export async function markAppointmentNoShow(op: Op, appointmentId: string): Promise<void> {
  const found = await op.db
    .selectFrom('appointments')
    .select('doctor_id')
    .where('id', '=', appointmentId)
    .executeTakeFirst();
  if (!found) throw notFound('That visit');
  await changeQueue(op, found.doctor_id, async () => {
    const appointment = (await lockAppointment(op.db, appointmentId))!;
    if (op.now < appointment.start_at)
      throw invalid('not_started', 'You can mark a no-show once the visit time has passed.');
    if (appointment.status !== 'booked')
      throw conflict('invalid_transition', 'This patient has already checked in or the visit has changed.');
    await setAppointmentStatus(op, appointmentId, 'booked', 'no_show');
  });
}

/** Closes an entry left open on an earlier day. Its length is unknown, so it is kept out of the statistics. */
export async function closeStaleEntry(op: Op, id: string): Promise<void> {
  const found = await repo.findEntry(op.db, id);
  if (!found) return;
  await repo.lockDay(op.db, found.doctor_id, found.service_date);
  // Read again now that the queue is locked. Someone may have just finished it.
  const entry = (await repo.findEntry(op.db, id))!;
  if (!['waiting', 'called', 'in_consultation'].includes(entry.status)) return;
  const seen = entry.status === 'in_consultation';
  await transition(op, entry, seen ? 'completed' : 'left', {
    auto_closed: true,
    ...(seen ? { finished_at: op.now } : {}),
  });
  if (entry.appointment_id)
    await setAppointmentStatus(op, entry.appointment_id, 'checked_in', seen ? 'completed' : 'cancelled');
}

// ---- Reading ----

export async function getQueues(op: Op, doctorId?: string): Promise<DoctorQueue[]> {
  const date = await today(op);
  const doctors = await listDoctors(op.db, { activeOnly: true, ...(doctorId ? { id: doctorId } : {}) });
  const versions = await repo.dayVersions(op.db, date);
  const rows = await repo.listEntries(
    op.db,
    date,
    doctors.map((d) => d.id),
  );
  const booked = await listAppointments(op.db, { date, bookedOnly: true, ...(doctorId ? { doctorId } : {}) });
  const queues = doctors.map((doctor): DoctorQueue => {
    const mine = rows.filter((e) => e.doctor_id === doctor.id);
    const current = mine.find((e) => e.status === 'called' || e.status === 'in_consultation');
    return {
      doctor,
      date,
      version: versions.get(doctor.id) ?? 0,
      serverTime: op.now.toISOString(),
      averageMinutes: doctor.slotMinutes,
      current: current ? repo.toEntry(current) : null,
      waiting: sortWaiting(mine).map((e, i) => ({ ...repo.toEntry(e), position: i + 1 })),
      done: mine
        .filter((e) => ['completed', 'no_show', 'left'].includes(e.status))
        .sort((a, b) => +(b.finished_at ?? b.checked_in_at) - +(a.finished_at ?? a.checked_in_at))
        .map(repo.toEntry),
      expected: booked.filter((a) => a.doctorId === doctor.id),
    };
  });
  return addEstimates(op, queues, new Map(rows.map((e) => [e.id, e.order_at])));
}

export async function getOwnQueue(op: Op): Promise<DoctorQueue> {
  const [queue] = await getQueues(op, op.actor.id!);
  if (!queue) throw notFound('Your queue');
  return queue;
}

async function toTracking(op: Op, entry: repo.EntryRow): Promise<Tracking> {
  const [queue] = await getQueues(op, entry.doctor_id);
  if (!queue || entry.service_date !== queue.date) throw notFound('That visit');
  const index = queue.waiting.findIndex((e) => e.id === entry.id);
  return {
    entryId: entry.id,
    token: repo.formatToken(entry.token_prefix, entry.token_number),
    status: entry.status,
    doctorId: entry.doctor_id,
    doctorName: queue.doctor.fullName,
    room: queue.doctor.room,
    position: index < 0 ? null : index + 1,
    patientsAhead: index < 0 ? null : index,
    estimate: queue.waiting[index]?.estimate ?? null,
    nowServing: queue.current?.token ?? null,
    isEmergency: entry.is_emergency,
    serverTime: queue.serverTime,
    version: queue.version,
  };
}

export async function trackMine(op: Op): Promise<Tracking[]> {
  const entries = await repo.listPatientEntries(op.db, op.actor.id!, await today(op));
  return Promise.all(entries.map((e) => toTracking(op, e)));
}

/** A walk-in has no account, so their private link carries a signature that cannot be guessed. */
export async function trackingLink(op: Op, entryId: string): Promise<TrackingLink> {
  if (!(await repo.findEntry(op.db, entryId))) throw notFound('That queue entry');
  const url = `${op.config.PUBLIC_URL}/track/${entryId}.${sign(op.config.APP_SECRET, 'track', entryId)}`;
  return { url, qr: await qrDataUrl(url) };
}

export async function trackByToken(op: Op, token: string): Promise<Tracking> {
  const [id = '', signature = ''] = token.split('.');
  const missing = notFound('That tracking link');
  if (!verifySignature(op.config.APP_SECRET, 'track', id, signature)) throw missing;
  const entry = await repo.findEntry(op.db, id);
  if (!entry) throw missing;
  return toTracking(op, entry);
}
