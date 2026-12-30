import pg from 'pg';
import { migrate } from '../src/db/migrate.ts';
import { ADMIN_URL, TEMPLATE, urlFor } from './database.ts';

/** Builds one migrated template database. Each test file then gets its own fast copy. */
export default async function setup(): Promise<void> {
  const client = new pg.Client({ connectionString: ADMIN_URL });
  await client.connect();
  const { rows } = await client.query<{ datname: string }>(
    "SELECT datname FROM pg_database WHERE datname LIKE 'qltest_%'",
  );
  for (const { datname } of rows) await client.query(`DROP DATABASE "${datname}" WITH (FORCE)`);
  await client.query(`CREATE DATABASE "${TEMPLATE}"`);
  await client.end();
  await migrate(urlFor(TEMPLATE));
}
