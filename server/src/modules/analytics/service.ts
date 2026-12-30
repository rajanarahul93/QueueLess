import type { Analytics } from '@queueless/shared';
import { sql } from 'kysely';
import type { Op } from '../../core/context.ts';
import { addDays, localDateOf } from '../../core/time.ts';
import { getSettings } from '../settings/service.ts';

const share = (part: number, whole: number) => (whole === 0 ? null : part / whole);

/**
 * Clinic figures for the last `days` days, today included. A wait runs from check-in to being called.
 * The no-show rate only counts visits with a known outcome, so today's later bookings do not dilute it.
 */
export async function getAnalytics(op: Op, days: number): Promise<Analytics> {
  const { timezone } = await getSettings(op.db);
  const to = localDateOf(op.now, timezone);
  const from = addDays(to, 1 - days);
  const wait = sql`extract(epoch FROM q.called_at - q.checked_in_at) / 60`;
  const consult = sql`extract(epoch FROM q.finished_at - q.started_at) / 60`;
  // Visits closed by the system overnight have no real end time.
  const seen = sql`q.status = 'completed' AND NOT q.auto_closed`;
  const inRange = sql`q.service_date BETWEEN ${from} AND ${to}`;

  const [totals, bookings, daily, peak, doctors] = await Promise.all([
    sql<{ seen: number; wait: number | null; median: number | null; consult: number | null; walk_ins: number }>`
      SELECT count(*) FILTER (WHERE ${seen})::int AS seen,
        (avg(${wait}) FILTER (WHERE ${seen}))::float8 AS wait,
        (percentile_cont(0.5) WITHIN GROUP (ORDER BY ${wait}) FILTER (WHERE ${seen}))::float8 AS median,
        (avg(${consult}) FILTER (WHERE ${seen}))::float8 AS consult,
        count(*) FILTER (WHERE q.appointment_id IS NULL)::int AS walk_ins
      FROM queue_entries q WHERE ${inRange}`.execute(op.db),
    sql<{ doctor_id: string; total: number; missed: number }>`
      SELECT doctor_id, count(*) FILTER (WHERE status IN ('completed', 'no_show'))::int AS total,
        count(*) FILTER (WHERE status = 'no_show')::int AS missed
      FROM appointments WHERE service_date BETWEEN ${from} AND ${to} GROUP BY doctor_id`.execute(op.db),
    sql<{ date: string; seen: number; wait: number | null }>`
      SELECT q.service_date AS date, count(*)::int AS seen, avg(${wait})::float8 AS wait
      FROM queue_entries q WHERE ${inRange} AND ${seen} GROUP BY 1 ORDER BY 1`.execute(op.db),
    // Averaged over the days the clinic really had patients, so holidays do not lower a weekday.
    sql<{ weekday: number; hour: number; arrivals: number }>`
      WITH a AS (SELECT q.service_date, extract(hour FROM q.checked_in_at AT TIME ZONE ${timezone})::int AS hour FROM queue_entries q WHERE ${inRange}),
        d AS (SELECT extract(isodow FROM service_date)::int AS weekday, count(DISTINCT service_date) AS days FROM a GROUP BY 1)
      SELECT d.weekday, a.hour, (count(*)::float8 / d.days) AS arrivals
      FROM a JOIN d ON d.weekday = extract(isodow FROM a.service_date)::int
      GROUP BY d.weekday, a.hour, d.days ORDER BY 1, 2`.execute(op.db),
    sql<{ id: string; name: string; seen: number; wait: number | null; consult: number | null }>`
      SELECT d.id, u.full_name AS name, count(q.id)::int AS seen, avg(${wait})::float8 AS wait, avg(${consult})::float8 AS consult
      FROM doctors d JOIN users u ON u.id = d.id
      LEFT JOIN queue_entries q ON q.doctor_id = d.id AND ${inRange} AND ${seen}
      GROUP BY d.id, u.full_name ORDER BY u.full_name`.execute(op.db),
  ]);
  const t = totals.rows[0]!;
  const booked = new Map(bookings.rows.map((b) => [b.doctor_id, b]));
  const bookedTotal = bookings.rows.reduce((n, b) => n + b.total, 0);
  const noShows = bookings.rows.reduce((n, b) => n + b.missed, 0);
  return {
    from,
    to,
    seen: t.seen,
    averageWaitMinutes: t.wait,
    medianWaitMinutes: t.median,
    averageConsultMinutes: t.consult,
    noShowRate: share(noShows, bookedTotal),
    noShows,
    bookedTotal,
    walkIns: t.walk_ins,
    daily: daily.rows.map((d) => ({ date: d.date, seen: d.seen, averageWaitMinutes: d.wait })),
    peak: peak.rows,
    doctors: doctors.rows.map((d) => ({
      doctorId: d.id,
      doctorName: d.name,
      seen: d.seen,
      averageWaitMinutes: d.wait,
      averageConsultMinutes: d.consult,
      noShowRate: share(booked.get(d.id)?.missed ?? 0, booked.get(d.id)?.total ?? 0),
    })),
  };
}
