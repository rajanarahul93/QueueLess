import type { AuditEntry, ResetLink, Role, User } from '@queueless/shared';
import type { Op } from '../../core/context.ts';
import { audit } from '../../core/audit.ts';
import { conflict, notFound } from '../../core/errors.ts';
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
  if (userId === op.actor.id && !input.isActive) {
    throw conflict('self_deactivate', 'You cannot deactivate your own account.');
  }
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

export async function issueResetLink(op: Op, userId: string): Promise<ResetLink> {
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
