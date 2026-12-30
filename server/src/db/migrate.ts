import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { sha256 } from '../core/crypto.ts';

const DIR = new URL('../../migrations/', import.meta.url);
const LOCK_ID = 7_201_001;

/** Applies plain SQL migrations in order. Safe to run from several instances at once. */
export async function migrate(databaseUrl: string): Promise<string[]> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    const { rows } = await client.query<{ name: string; checksum: string }>(
      'SELECT name, checksum FROM schema_migrations',
    );
    const done = new Map(rows.map((r) => [r.name, r.checksum]));
    const files = (await readdir(DIR)).filter((f) => f.endsWith('.sql')).sort();
    for (const name of files) {
      const text = await readFile(new URL(name, DIR), 'utf8');
      const checksum = sha256(text);
      if (done.has(name)) {
        if (done.get(name) !== checksum) throw new Error(`Migration ${name} was edited after it was applied`);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(text);
        await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [name, checksum]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${name} failed`, { cause: error });
      }
      applied.push(name);
    }
  } finally {
    await client.end(); // Also releases the advisory lock.
  }
  return applied;
}
