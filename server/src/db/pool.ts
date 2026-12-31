import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { Database, Db } from './types.ts';

// Dates stay as YYYY-MM-DD strings, because a calendar date has no timezone.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

export function createDb(databaseUrl: string, max: number): { pool: pg.Pool; db: Db } {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 15_000,
    // If a server freezes halfway through a change, PostgreSQL gives up its locks for it.
    idle_in_transaction_session_timeout: 30_000,
  });
  return { pool, db: new Kysely<Database>({ dialect: new PostgresDialect({ pool }) }) };
}
