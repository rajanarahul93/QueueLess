import type { LiveEvent } from '@queueless/shared';
import { sql } from 'kysely';
import type { Db } from '../db/types.ts';

export const CHANNEL = 'queueless_live';

/** PostgreSQL allows 8,000 bytes per message, and an ID takes about 39. */
const USERS_PER_MESSAGE = 150;

/** `userIds` limits delivery to those users. Without it, every connected client is told. */
export type BusMessage = { event: LiveEvent; userIds?: string[] };

/**
 * Publishes through PostgreSQL NOTIFY. Called inside the transaction that made the change, so
 * listeners hear about it only if it commits, and only after it is visible to them.
 */
export async function publish(db: Db, message: BusMessage): Promise<void> {
  const { event, userIds } = message;
  const parts = userIds
    ? Array.from({ length: Math.ceil(userIds.length / USERS_PER_MESSAGE) }, (_, i) => ({
        event,
        userIds: userIds.slice(i * USERS_PER_MESSAGE, (i + 1) * USERS_PER_MESSAGE),
      }))
    : [{ event }];
  for (const part of parts) await sql`SELECT pg_notify(${CHANNEL}, ${JSON.stringify(part)})`.execute(db);
}
