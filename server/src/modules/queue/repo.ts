import type { QueueEntry } from '@queueless/shared';
import type { Selectable } from 'kysely';
import type { Db, QueueEntriesTable } from '../../db/types.ts';
import type { Orderable } from './rules.ts';

const base = (db: Db) =>
  db
    .selectFrom('queue_entries as q')
    .innerJoin('doctors as d', 'd.id', 'q.doctor_id')
    .leftJoin('appointments as a', 'a.id', 'q.appointment_id')
    .selectAll('q')
    .select(['d.token_prefix', 'a.start_at as slot_at']);

export type EntryRow = Selectable<QueueEntriesTable> & { token_prefix: string; slot_at: Date | null };

export const formatToken = (prefix: string, number: number): string => `${prefix}-${String(number).padStart(3, '0')}`;

export const toOrderable = (row: EntryRow): Orderable => ({
  id: row.id,
  isEmergency: row.is_emergency,
  orderAt: row.order_at,
  tokenNumber: row.token_number,
});

export const toEntry = (row: EntryRow): QueueEntry => ({
  id: row.id,
  doctorId: row.doctor_id,
  token: formatToken(row.token_prefix, row.token_number),
  kind: row.appointment_id ? 'appointment' : 'walk_in',
  status: row.status,
  patientName: row.patient_name,
  patientPhone: row.patient_phone,
  reason: row.reason,
  isEmergency: row.is_emergency,
  emergencyReason: row.emergency_reason,
  slotAt: row.slot_at?.toISOString() ?? null,
  effectiveAt: row.effective_at.toISOString(),
  checkedInAt: row.checked_in_at.toISOString(),
  calledAt: row.called_at?.toISOString() ?? null,
  startedAt: row.started_at?.toISOString() ?? null,
  finishedAt: row.finished_at?.toISOString() ?? null,
  movedManually: row.moved_manually,
  position: null,
  estimate: null,
});

/** Creates the day's row if needed and locks it until the transaction ends. */
export async function lockDay(db: Db, doctorId: string, date: string) {
  await db
    .insertInto('queue_days')
    .values({ doctor_id: doctorId, service_date: date })
    .onConflict((oc) => oc.doNothing())
    .execute();
  return db
    .selectFrom('queue_days')
    .selectAll()
    .where('doctor_id', '=', doctorId)
    .where('service_date', '=', date)
    .forUpdate()
    .executeTakeFirstOrThrow();
}

export const bumpVersion = async (db: Db, doctorId: string, date: string): Promise<number> => {
  const row = await db
    .updateTable('queue_days')
    .set((eb) => ({ version: eb('version', '+', 1) }))
    .where('doctor_id', '=', doctorId)
    .where('service_date', '=', date)
    .returning('version')
    .executeTakeFirstOrThrow();
  return row.version;
};

export const listEntries = (db: Db, date: string, doctorIds: string[]): Promise<EntryRow[]> =>
  doctorIds.length === 0
    ? Promise.resolve([])
    : base(db).where('q.service_date', '=', date).where('q.doctor_id', 'in', doctorIds).execute();

export const findEntry = (db: Db, id: string): Promise<EntryRow | undefined> =>
  base(db).where('q.id', '=', id).executeTakeFirst();

export const listPatientEntries = (db: Db, patientId: string, date: string): Promise<EntryRow[]> =>
  base(db)
    .where('q.patient_id', '=', patientId)
    .where('q.service_date', '=', date)
    .orderBy('q.checked_in_at', 'desc')
    .execute();

export async function dayVersions(db: Db, date: string): Promise<Map<string, number>> {
  const rows = await db
    .selectFrom('queue_days')
    .select(['doctor_id', 'version'])
    .where('service_date', '=', date)
    .execute();
  return new Map(rows.map((r) => [r.doctor_id, r.version]));
}
