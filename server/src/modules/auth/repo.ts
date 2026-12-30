import type { User } from '@queueless/shared';
import type { Selectable } from 'kysely';
import type { Db, UsersTable } from '../../db/types.ts';

export const toUser = (row: Selectable<UsersTable>): User => ({
  id: row.id,
  fullName: row.full_name,
  email: row.email,
  phone: row.phone,
  role: row.role,
  isActive: row.is_active,
});

export const findByEmail = (db: Db, email: string) =>
  db.selectFrom('users').selectAll().where('email', '=', email).executeTakeFirst();

export const findById = (db: Db, id: string) =>
  db.selectFrom('users').selectAll().where('id', '=', id).executeTakeFirst();

export const insertUser = (
  db: Db,
  user: {
    email: string;
    full_name: string;
    phone: string | null;
    role: User['role'];
    password_hash: string | null;
    created_at: Date;
  },
) => db.insertInto('users').values(user).returningAll().executeTakeFirstOrThrow();

export const findSessionUser = (db: Db, tokenHash: Buffer, now: Date) =>
  db
    .selectFrom('sessions')
    .innerJoin('users', 'users.id', 'sessions.user_id')
    .selectAll('users')
    .where('sessions.token_hash', '=', tokenHash)
    .where('sessions.expires_at', '>', now)
    .where('users.is_active', '=', true)
    .executeTakeFirst();

export const deleteSessions = (db: Db, userId: string) =>
  db.deleteFrom('sessions').where('user_id', '=', userId).execute();
