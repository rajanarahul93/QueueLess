import type { LiveEvent } from '@queueless/shared';
import { sql } from 'kysely';
import type { Db } from '../db/types.ts';

export const CHANNEL = 'queueless_live';

/** `userIds` limits delivery to those users. Without it, every connected client is told. */
export type BusMessage = { event: LiveEvent; userIds?: string[] };

/**
 * Publishes through PostgreSQL NOTIFY. Called inside the transaction that made the change, so
 * listeners hear about it only if it commits, and only after it is visible to them.
 */
export async function publish(db: Db, message: BusMessage): Promise<void> {
  await sql`SELECT pg_notify(${CHANNEL}, ${JSON.stringify(message)})`.execute(db);
}
