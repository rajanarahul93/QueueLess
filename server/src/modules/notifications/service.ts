import type { DoctorQueue, Notification } from '@queueless/shared';
import type { Op } from '../../core/context.ts';
import { publish } from '../../core/events.ts';
import { formatWhen, minutesBetween } from '../../core/time.ts';

const NEAR_POSITION = 4; // Three patients ahead.
const CHANGE_MINUTES = 10;

interface NewNotification {
  userId: string;
  kind: Notification['kind'];
  title: string;
  body: string;
  dedupeKey: string;
}

/** Saves notifications and tells the users' open browsers. The unique key makes repeats harmless. */
export async function notify(op: Op, items: NewNotification[]): Promise<void> {
  if (items.length === 0) return;
  const inserted = await op.db
    .insertInto('notifications')
    .values(
      items.map((n) => ({
        user_id: n.userId,
        kind: n.kind,
        title: n.title,
        body: n.body,
        dedupe_key: n.dedupeKey,
        created_at: op.now,
        read_at: null,
      })),
    )
    .onConflict((oc) => oc.doNothing())
    .returning('user_id')
    .execute();
  if (inserted.length > 0) {
    await publish(op.db, { event: { type: 'notifications' }, userIds: [...new Set(inserted.map((r) => r.user_id))] });
  }
}

/**
 * Compares a queue with what its patients were last told. Runs inside every queue change, and once a minute
 * for overrunning consultations, always while holding the queue lock.
 */
export async function notifyQueue(op: Op, queue: DoctorQueue, timezone: string): Promise<void> {
  const { doctor, date, current, waiting } = queue;
  const people = await op.db
    .selectFrom('queue_entries')
    .select(['id', 'patient_id', 'announced_start_at'])
    .where('doctor_id', '=', doctor.id)
    .where('service_date', '=', date)
    .where('patient_id', 'is not', null)
    .where('status', 'in', ['waiting', 'called'])
    .execute();
  const known = new Map(people.map((p) => [p.id, { userId: p.patient_id!, announced: p.announced_start_at }]));
  const items: NewNotification[] = [];

  const called = current?.status === 'called' ? known.get(current.id) : undefined;
  if (current && called) {
    items.push({
      userId: called.userId,
      kind: 'called',
      title: `It’s your turn, ${current.token}`,
      body: `Please go to ${doctor.room} now. ${doctor.fullName} is ready for you.`,
      dedupeKey: `called:${current.id}:${current.calledAt}`,
    });
  }
  for (const entry of waiting) {
    const person = known.get(entry.id);
    if (!person || !entry.estimate) continue;
    const position = entry.position!;
    if (position === 1) {
      items.push({
        userId: person.userId,
        kind: 'next',
        title: `You’re next, ${entry.token}`,
        body: `Please wait near ${doctor.room}.`,
        dedupeKey: `next:${entry.id}`,
      });
    } else if (position <= NEAR_POSITION) {
      items.push({
        userId: person.userId,
        kind: 'near',
        title: 'Your turn is near',
        body: `${position - 1} ${position === 2 ? 'person is' : 'people are'} ahead of you for ${doctor.fullName}.`,
        dedupeKey: `near:${entry.id}`,
      });
    }
    const startAt = new Date(entry.estimate.startAt);
    const moved = person.announced ? minutesBetween(person.announced, startAt) : null;
    if (moved !== null && Math.abs(moved) < CHANGE_MINUTES) continue;
    await op.db.updateTable('queue_entries').set({ announced_start_at: startAt }).where('id', '=', entry.id).execute();
    if (moved === null || position === 1) continue; // The first estimate is on screen, and "you're next" says enough.
    items.push({
      userId: person.userId,
      kind: 'estimate_changed',
      title: moved > 0 ? 'Your wait is longer than expected' : 'Your turn may come sooner',
      body: `You should now be seen around ${formatWhen(startAt, timezone).split(' at ')[1]}.`,
      dedupeKey: `estimate:${entry.id}:${op.now.getTime()}`,
    });
  }
  await notify(op, items);
}

export async function listNotifications(op: Op): Promise<Notification[]> {
  const rows = await op.db
    .selectFrom('notifications')
    .selectAll()
    .where('user_id', '=', op.actor.id!)
    .orderBy('created_at', 'desc')
    .limit(30)
    .execute();
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as Notification['kind'],
    title: r.title,
    body: r.body,
    createdAt: r.created_at.toISOString(),
    readAt: r.read_at?.toISOString() ?? null,
  }));
}

export async function markAllRead(op: Op): Promise<void> {
  await op.db
    .updateTable('notifications')
    .set({ read_at: op.now })
    .where('user_id', '=', op.actor.id!)
    .where('read_at', 'is', null)
    .execute();
}
