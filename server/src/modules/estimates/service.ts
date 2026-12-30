import type { DoctorQueue, QueueEntry } from '@queueless/shared';
import { sql } from 'kysely';
import type { Op } from '../../core/context.ts';
import { loadCalendars } from '../doctors/repo.ts';
import { windowsOn } from '../doctors/slots.ts';
import { getSettings } from '../settings/service.ts';
import { modelDuration, projectQueue, RECENT_LIMIT, type DurationModel } from './engine.ts';

const minutes = sql<number>`(extract(epoch FROM finished_at - started_at) / 60)::float8`;

/** Real consultation lengths, newest first. Ones closed by the system overnight are ignored. */
async function loadModels(op: Op, doctors: { id: string; slotMinutes: number }[]): Promise<Map<string, DurationModel>> {
  const finished = op.db.selectFrom('queue_entries').where('status', '=', 'completed').where('auto_closed', '=', false);
  // One index range scan per doctor, instead of reading everyone's history.
  const recent = await sql<{ doctor_id: string; minutes: number }>`
    SELECT d.id AS doctor_id, r.minutes FROM unnest(${doctors.map((d) => d.id)}::uuid[]) AS d(id)
    CROSS JOIN LATERAL (${finished
      .select(minutes.as('minutes'))
      .where('doctor_id', '=', sql<string>`d.id`)
      .orderBy('finished_at', 'desc')
      .limit(RECENT_LIMIT)}) r`.execute(op.db);
  const byDoctor = Map.groupBy(recent.rows, (r) => r.doctor_id);
  // Only a doctor with little history of their own needs the clinic-wide average.
  const needClinic = doctors.some((d) => (byDoctor.get(d.id)?.length ?? 0) < RECENT_LIMIT);
  const clinic = needClinic
    ? (await finished.select(minutes.as('minutes')).orderBy('finished_at', 'desc').limit(200).execute()).map(
        (r) => r.minutes,
      )
    : [];
  return new Map(
    doctors.map((d) => [
      d.id,
      modelDuration({ recent: (byDoctor.get(d.id) ?? []).map((r) => r.minutes), clinic, slotMinutes: d.slotMinutes }),
    ]),
  );
}

/** Adds a predicted start and a wait range to every waiting patient. `orderAt` is each entry's sort time. */
export async function addEstimates(op: Op, queues: DoctorQueue[], orderAt: Map<string, Date>): Promise<DoctorQueue[]> {
  if (queues.length === 0) return queues;
  const { timezone, graceMinutes } = await getSettings(op.db);
  const doctors = queues.map((q) => q.doctor);
  const date = queues[0]!.date;
  const models = await loadModels(op, doctors);
  const calendars = await loadCalendars(op.db, doctors, date, date, timezone);
  return queues.map((queue) => {
    const model = models.get(queue.doctor.id)!;
    const calendar = calendars.get(queue.doctor.id)!;
    const { current } = queue;
    const projections = projectQueue({
      now: op.now,
      // Once the doctor has seen someone today they are clearly working, whatever the timetable says.
      opensAt: queue.done.some((e) => e.startedAt) ? null : (windowsOn(calendar, date, timezone)[0]?.startAt ?? null),
      current: current && {
        status: current.status as 'called' | 'in_consultation',
        startedAt: current.startedAt ? new Date(current.startedAt) : null,
      },
      waiting: queue.waiting.map((e) => ({ id: e.id, isEmergency: e.isEmergency, orderAt: orderAt.get(e.id)! })),
      expected: queue.expected.map((a) => ({ startAt: new Date(a.startAt) })),
      off: calendar.off,
      graceMinutes,
      model,
    });
    const waiting = queue.waiting.map((entry, i): QueueEntry => {
      const p = projections[i]!;
      return {
        ...entry,
        estimate: { startAt: p.startAt.toISOString(), minMinutes: p.minMinutes, maxMinutes: p.maxMinutes },
      };
    });
    return { ...queue, averageMinutes: Math.round(model.mean * 10) / 10, waiting };
  });
}
