import { sql } from 'kysely';
import type { AppContext } from './context.ts';
import { AppError } from './errors.ts';

export interface Limit {
  bucket: string;
  max: number;
  windowMinutes: number;
}

/** Fixed-window counter in PostgreSQL, so the limit is shared by every API instance. */
export async function consume(ctx: AppContext, limit: Limit): Promise<void> {
  const size = limit.windowMinutes * 60_000;
  const windowStart = new Date(Math.floor(ctx.clock().getTime() / size) * size);
  const row = await ctx.db
    .insertInto('rate_limits')
    .values({ bucket: limit.bucket, window_start: windowStart, hits: 1 })
    .onConflict((oc) => oc.columns(['bucket', 'window_start']).doUpdateSet({ hits: sql`rate_limits.hits + 1` }))
    .returning('hits')
    .executeTakeFirstOrThrow();
  if (row.hits > limit.max) {
    const retryAfter = Math.ceil((windowStart.getTime() + size - ctx.clock().getTime()) / 1000);
    throw new AppError(429, 'rate_limited', 'Too many attempts. Please wait a few minutes and try again.', {
      retryAfter,
    });
  }
}

/** Gives back a hit, used after a successful login so only failures count. */
export async function refund(ctx: AppContext, limit: Limit): Promise<void> {
  await ctx.db
    .updateTable('rate_limits')
    .set({ hits: sql`greatest(hits - 1, 0)` })
    .where('bucket', '=', limit.bucket)
    .execute();
}
