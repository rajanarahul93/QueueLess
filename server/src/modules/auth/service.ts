import type { ResetLink, User } from '@queueless/shared';
import type { AppContext, Op } from '../../core/context.ts';
import { hashPassword, hashToken, newToken, verifyPassword } from '../../core/crypto.ts';
import { AppError, invalid } from '../../core/errors.ts';
import { consume, refund, type Limit } from '../../core/rate-limit.ts';
import { audit } from '../../core/audit.ts';
import { addMinutes } from '../../core/time.ts';
import type { Db } from '../../db/types.ts';
import * as repo from './repo.ts';

// Staff often share computers, so their sessions end with the shift.
const SESSION_HOURS = { patient: 14 * 24, receptionist: 12, doctor: 12, admin: 12 } as const;
const RESET_MINUTES = 24 * 60;

export interface NewSession {
  user: User;
  token: string;
  expiresAt: Date;
}

async function startSession(db: Db, user: User, now: Date): Promise<NewSession> {
  const token = newToken();
  const expiresAt = addMinutes(now, SESSION_HOURS[user.role] * 60);
  await db
    .insertInto('sessions')
    .values({ token_hash: hashToken(token), user_id: user.id, created_at: now, expires_at: expiresAt })
    .execute();
  return { user, token, expiresAt };
}

export async function signup(
  ctx: AppContext,
  ip: string,
  input: { fullName: string; email: string; phone: string; password: string },
): Promise<NewSession> {
  await consume(ctx, { bucket: `signup:ip:${ip}`, max: 60, windowMinutes: 60 });
  const passwordHash = await hashPassword(input.password);
  return ctx.db.transaction().execute(async (trx) => {
    const now = ctx.clock();
    const row = await repo.insertUser(trx, {
      email: input.email,
      full_name: input.fullName,
      phone: input.phone,
      role: 'patient',
      password_hash: passwordHash,
      created_at: now,
    });
    const op: Op = {
      db: trx,
      now,
      config: ctx.config,
      actor: { id: row.id, role: 'patient', name: row.full_name },
    };
    await audit(op, { action: 'user.signup', entityType: 'user', entityId: row.id });
    return startSession(trx, repo.toUser(row), now);
  });
}

// Verified when the email is unknown, so response time does not reveal which accounts exist.
const dummyHash = hashPassword('not-a-real-password');

export async function login(ctx: AppContext, ip: string, email: string, password: string): Promise<NewSession> {
  // The account limit is strict. The IP limit is loose because a clinic's patients share one Wi-Fi address.
  // Visitors share the public demo's accounts, so there one visitor's failures must not lock out the others.
  const limits: Limit[] = [
    { bucket: `login:account:${email}${ctx.config.publicDemo ? `:${ip}` : ''}`, max: 10, windowMinutes: 15 },
    { bucket: `login:ip:${ip}`, max: 100, windowMinutes: 15 },
  ];
  for (const limit of limits) await consume(ctx, limit);
  const row = await repo.findByEmail(ctx.db, email);
  const matches = await verifyPassword(password, row?.password_hash ?? (await dummyHash));
  const refused = new AppError(401, 'bad_credentials', 'Email or password is incorrect.');
  if (!row?.password_hash || !matches || !row.is_active) throw refused;
  const { id, password_hash } = row;
  const session = await ctx.db.transaction().execute(async (trx) => {
    // Checking takes a moment. If the password changed meanwhile, the old one must not open a session.
    const unchanged = await trx
      .selectFrom('users')
      .select('id')
      .where('id', '=', id)
      .where('password_hash', '=', password_hash)
      .forShare()
      .executeTakeFirst();
    if (!unchanged) throw refused;
    return startSession(trx, repo.toUser(row), ctx.clock());
  });
  for (const limit of limits) await refund(ctx, limit);
  return session;
}

export const logout = (db: Db, token: string) =>
  db.deleteFrom('sessions').where('token_hash', '=', hashToken(token)).execute();

/** There is no email service, so an admin hands this one-time link to the user. */
export async function createResetLink(op: Op, userId: string): Promise<ResetLink> {
  await op.db.deleteFrom('password_resets').where('user_id', '=', userId).execute();
  const token = newToken();
  const expiresAt = addMinutes(op.now, RESET_MINUTES);
  await op.db
    .insertInto('password_resets')
    .values({ token_hash: hashToken(token), user_id: userId, expires_at: expiresAt, used_at: null })
    .execute();
  // The token sits in the URL fragment, which browsers never send to servers or proxies.
  return { url: `${op.config.PUBLIC_URL}/reset#${token}`, expiresAt: expiresAt.toISOString() };
}

export async function resetPassword(ctx: AppContext, ip: string, token: string, password: string): Promise<void> {
  await consume(ctx, { bucket: `reset:ip:${ip}`, max: 30, windowMinutes: 15 });
  const passwordHash = await hashPassword(password);
  await ctx.db.transaction().execute(async (trx) => {
    const now = ctx.clock();
    // A single conditional update means two simultaneous attempts cannot both use the link.
    const used = await trx
      .updateTable('password_resets')
      .set({ used_at: now })
      .where('token_hash', '=', hashToken(token))
      .where('used_at', 'is', null)
      .where('expires_at', '>', now)
      .returning('user_id')
      .executeTakeFirst();
    if (!used)
      throw invalid('reset_invalid', 'This link has expired or was already used. Ask the clinic for a new one.');
    await setPassword(
      { db: trx, now, config: ctx.config, actor: { id: used.user_id, role: 'guest', name: '' } },
      used.user_id,
      passwordHash,
    );
  });
}

export async function changePassword(op: Op, current: string, next: string): Promise<void> {
  const row = await repo.findById(op.db, op.actor.id!);
  if (!row?.password_hash || !(await verifyPassword(current, row.password_hash))) {
    throw invalid('bad_credentials', 'Your current password is incorrect.');
  }
  await setPassword(op, row.id, await hashPassword(next));
}

async function setPassword(op: Op, userId: string, passwordHash: string): Promise<void> {
  await op.db.updateTable('users').set({ password_hash: passwordHash }).where('id', '=', userId).execute();
  await repo.deleteSessions(op.db, userId);
  await audit(op, { action: 'user.password_set', entityType: 'user', entityId: userId });
}
