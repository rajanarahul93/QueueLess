import type { Role } from '@queueless/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest, RawServerDefault } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FastifyBaseLogger } from 'fastify';
import type { Actor, AppContext, Op } from './context.ts';
import { sha256 } from './crypto.ts';
import { AppError, forbidden } from './errors.ts';

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor;
  }
}

export type App = FastifyInstance<
  RawServerDefault,
  IncomingMessage,
  ServerResponse,
  FastifyBaseLogger,
  ZodTypeProvider
>;

/**
 * Server-side role check. The UI hides controls too, but this is the check that counts.
 * Use it as onRequest, so it runs before the body is read and guests learn nothing about the fields.
 */
export const requireRole =
  (...roles: Role[]) =>
  async (req: FastifyRequest): Promise<void> => {
    if (req.actor.role === 'guest') throw new AppError(401, 'unauthenticated', 'Please log in to continue.');
    if (!roles.some((role) => role === req.actor.role)) throw forbidden();
  };
export const requireLogin = requireRole('patient', 'receptionist', 'doctor', 'admin');

/** Read-only operation context. */
export const readOp = (ctx: AppContext, req: FastifyRequest): Op => ({
  db: ctx.db,
  now: ctx.clock(),
  actor: req.actor,
  config: ctx.config,
});

/**
 * Runs a write in one transaction. With an Idempotency-Key header the key, the change and the stored
 * response commit together, so a retry replays the first result and never repeats the change.
 * A concurrent retry waits on the key's unique index until the first attempt commits or rolls back.
 */
export async function mutate<T>(
  ctx: AppContext,
  req: FastifyRequest,
  reply: FastifyReply,
  run: (op: Op) => Promise<T>,
  scope: string | null = req.actor.id,
): Promise<T> {
  const header = req.headers['idempotency-key'];
  const key = typeof header === 'string' ? header : null;
  if (key !== null && (key.length < 8 || key.length > 100)) {
    throw new AppError(400, 'bad_idempotency_key', 'Idempotency-Key must be 8 to 100 characters.');
  }
  return ctx.db.transaction().execute(async (trx) => {
    const op: Op = { db: trx, now: ctx.clock(), actor: req.actor, config: ctx.config };
    if (key === null || scope === null) return run(op);

    const requestHash = sha256(`${req.method} ${req.url} ${JSON.stringify(req.body ?? null)}`);
    const claimed = await trx
      .insertInto('idempotency_keys')
      .values({ scope, key, request_hash: requestHash, status_code: null, response: null, created_at: op.now })
      .onConflict((oc) => oc.doNothing())
      .returning('key')
      .executeTakeFirst();
    if (!claimed) {
      const previous = await trx
        .selectFrom('idempotency_keys')
        .select(['request_hash', 'response'])
        .where('scope', '=', scope)
        .where('key', '=', key)
        .executeTakeFirstOrThrow();
      if (previous.request_hash !== requestHash) {
        throw new AppError(422, 'idempotency_mismatch', 'This request key was already used for a different request.');
      }
      reply.header('Idempotent-Replay', 'true');
      return previous.response as T;
    }
    const result = await run(op);
    await trx
      .updateTable('idempotency_keys')
      .set({ status_code: 200, response: JSON.stringify(result) })
      .where('scope', '=', scope)
      .where('key', '=', key)
      .execute();
    return result;
  });
}
