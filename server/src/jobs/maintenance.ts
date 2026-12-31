import { sql } from 'kysely';
import { SYSTEM, type AppContext, type Op } from '../core/context.ts';
import { localDateOf } from '../core/time.ts';
import { setAppointmentStatus } from '../modules/appointments/service.ts';
import { closeStaleEntry, refreshNotifications } from '../modules/queue/service.ts';
import { getSettings } from '../modules/settings/service.ts';

const LOCK_ID = 7_201_003;
const EVERY_MS = 60_000;
/** Notifications describe visits, so they are not kept longer than they are useful. */
const NOTIFICATION_DAYS = 90;

/** Runs one task in its own transaction. If another instance is already doing it, skips this round. */
async function exclusive(ctx: AppContext, key: number, run: (op: Op) => Promise<void>): Promise<void> {
  await ctx.db.transaction().execute(async (trx) => {
    const { rows } = await sql<{ ok: boolean }>`SELECT pg_try_advisory_xact_lock(${LOCK_ID}, ${key}) AS ok`.execute(
      trx,
    );
    if (rows[0]?.ok) await run({ db: trx, now: ctx.clock(), actor: SYSTEM, config: ctx.config });
  });
}

/** Estimates drift while a consultation overruns, even when nobody touches the queue. */
export async function refreshEstimates(ctx: AppContext): Promise<void> {
  const { timezone } = await getSettings(ctx.db);
  const active = await ctx.db
    .selectFrom('queue_entries')
    .select('doctor_id')
    .distinct()
    .where('service_date', '=', localDateOf(ctx.clock(), timezone))
    .where('status', '=', 'waiting')
    .where('patient_id', 'is not', null)
    .execute();
  for (const { doctor_id } of active) {
    await ctx.db
      .transaction()
      .execute((trx) =>
        refreshNotifications({ db: trx, now: ctx.clock(), actor: SYSTEM, config: ctx.config }, doctor_id),
      );
  }
}

/** Settles visits nobody closed on earlier days, so they do not distort reports or estimates. */
export const closePastDays = (ctx: AppContext) =>
  exclusive(ctx, 1, async (op) => {
    const today = localDateOf(op.now, (await getSettings(op.db)).timezone);
    const entries = await op.db
      .selectFrom('queue_entries')
      .select('id')
      .where('service_date', '<', today)
      .where('status', 'in', ['waiting', 'called', 'in_consultation'])
      .execute();
    for (const { id } of entries) await closeStaleEntry(op, id);
    const missed = await op.db
      .selectFrom('appointments')
      .select('id')
      .where('service_date', '<', today)
      .where('status', '=', 'booked')
      .execute();
    for (const { id } of missed) await setAppointmentStatus(op, id, 'booked', 'no_show');
  });

export const deleteExpired = (ctx: AppContext) =>
  exclusive(ctx, 2, async (op) => {
    const dayAgo = new Date(op.now.getTime() - 86_400_000);
    const longAgo = new Date(op.now.getTime() - NOTIFICATION_DAYS * 86_400_000);
    await op.db.deleteFrom('sessions').where('expires_at', '<', op.now).execute();
    await op.db.deleteFrom('chat_sessions').where('expires_at', '<', op.now).execute();
    await op.db.deleteFrom('password_resets').where('expires_at', '<', op.now).execute();
    await op.db.deleteFrom('rate_limits').where('window_start', '<', dayAgo).execute();
    await op.db.deleteFrom('idempotency_keys').where('created_at', '<', dayAgo).execute();
    await op.db.deleteFrom('notifications').where('created_at', '<', longAgo).execute();
  });

export function startMaintenance(ctx: AppContext): () => Promise<void> {
  let running: Promise<void> = Promise.resolve();
  let busy = false;
  const tick = async () => {
    for (const task of [refreshEstimates, closePastDays, deleteExpired]) {
      try {
        await task(ctx);
      } catch (error) {
        ctx.log.error({ err: error, task: task.name }, 'maintenance task failed');
      }
    }
  };
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    running = tick().finally(() => (busy = false));
  }, EVERY_MS);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
