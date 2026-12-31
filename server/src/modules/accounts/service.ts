import type { AuditEntry, ResetLink, Role, User } from '@queueless/shared';
import type { Op } from '../../core/context.ts';
import { audit } from '../../core/audit.ts';
import { conflict, notFound, offInDemo } from '../../core/errors.ts';
import { createResetLink } from '../auth/service.ts';
import * as authRepo from '../auth/repo.ts';

export async function listUsers(op: Op, filter: { role?: Role | undefined; q?: string | undefined }): Promise<User[]> {
  let query = op.db.selectFrom('users').selectAll().orderBy('full_name').limit(100);
  if (filter.role) query = query.where('role', '=', filter.role);
  if (filter.q) {
    const pattern = `%${filter.q.replace(/[\\%_]/g, '\\$&')}%`;
    query = query.where((eb) =>
      eb.or([eb('full_name', 'ilike', pattern), eb('email', 'ilike', pattern), eb('phone', 'ilike', pattern)]),
    );
  }
  return (await query.execute()).map(authRepo.toUser);
}

export async function createUser(
  op: Op,
  input: { fullName: string; email: string; phone: string; role: Role },
): Promise<{ user: User; resetLink: ResetLink }> {
  const row = await authRepo.insertUser(op.db, {
    email: input.email,
    full_name: input.fullName,
    phone: input.phone,
    role: input.role,
    password_hash: null,
    created_at: op.now,
  });
  await audit(op, { action: 'user.created', entityType: 'user', entityId: row.id, details: { role: input.role } });
  return { user: authRepo.toUser(row), resetLink: await createResetLink(op, row.id) };
}

export async function updateUser(
  op: Op,
  userId: string,
  input: { fullName: string; phone?: string; isActive: boolean },
): Promise<User> {
  if (op.config.publicDemo && !input.isActive) throw offInDemo('Switching off accounts');
  if (userId === op.actor.id && !input.isActive) {
    throw conflict('self_deactivate', 'You cannot deactivate your own account.');
  }
  if (!input.isActive) await requireNoUpcoming(op, userId);
  const row = await op.db
    .updateTable('users')
    .set({ full_name: input.fullName, is_active: input.isActive, ...(input.phone ? { phone: input.phone } : {}) })
    .where('id', '=', userId)
    .returningAll()
    .executeTakeFirst();
  if (!row) throw notFound('That user');
  if (!input.isActive) await authRepo.deleteSessions(op.db, userId);
  await audit(op, {
    action: 'user.updated',
    entityType: 'user',
    entityId: userId,
    details: { isActive: input.isActive },
  });
  return authRepo.toUser(row);
}

/** Switching off a doctor or patient must not strand visits that are booked, or patients who are waiting. */
async function requireNoUpcoming(op: Op, userId: string): Promise<void> {
  // Same locks as booking and check-in, so nothing can be added while the account is being switched off.
  // The doctor comes first, as in updateDoctor, so two edits of one doctor cannot deadlock.
  await op.db.selectFrom('doctors').select('id').where('id', '=', userId).forNoKeyUpdate().execute();
  await op.db.selectFrom('users').select('id').where('id', '=', userId).forNoKeyUpdate().execute();
  const open = await op.db
    .selectFrom('appointments')
    .select('id')
    .where((eb) => eb.or([eb('doctor_id', '=', userId), eb('patient_id', '=', userId)]))
    .where('status', '=', 'booked')
    .where('start_at', '>', op.now)
    .limit(1)
    .executeTakeFirst();
  if (open) throw conflict('has_bookings', 'This person has upcoming visits. Move or cancel them first.');
  const waiting = await op.db
    .selectFrom('queue_entries')
    .select('id')
    .where('doctor_id', '=', userId)
    .where('status', 'in', ['waiting', 'called', 'in_consultation'])
    .limit(1)
    .executeTakeFirst();
  if (waiting) throw conflict('has_queue', 'This doctor still has patients in the queue. Finish the queue first.');
}

export async function issueResetLink(op: Op, userId: string): Promise<ResetLink> {
  if (op.config.publicDemo) throw offInDemo('Issuing reset links');
  const row = await authRepo.findById(op.db, userId);
  if (!row) throw notFound('That user');
  await audit(op, { action: 'user.reset_link_issued', entityType: 'user', entityId: userId });
  return createResetLink(op, userId);
}

export async function listAudit(op: Op, before: string | undefined): Promise<AuditEntry[]> {
  let query = op.db
    .selectFrom('audit_log')
    .leftJoin('users', 'users.id', 'audit_log.actor_id')
    .selectAll('audit_log')
    .select('users.full_name')
    .orderBy('audit_log.id', 'desc')
    .limit(50);
  if (before) query = query.where('audit_log.id', '<', before);
  return (await query.execute()).map((row) => ({
    id: row.id,
    at: row.at.toISOString(),
    actorName: row.full_name ?? (row.actor_role === 'system' ? 'System' : 'Guest'),
    actorRole: row.actor_role,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    details: row.details,
  }));
}
