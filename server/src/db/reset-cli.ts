/**
 * Deletes everything in the demo database and seeds it again. Refuses to run in production.
 * The browser tests pass a timezone. Otherwise the clinic is in India.
 */
import { sql } from 'kysely';
import { loadConfig } from '../config.ts';
import { publish } from '../core/events.ts';
import { saveSettings } from '../modules/settings/service.ts';
import { migrate } from './migrate.ts';
import { createDb } from './pool.ts';
import { CLINIC } from './seed-data.ts';
import { seedDemo } from './seed.ts';

const config = loadConfig();
if (config.APP_ENV === 'production') throw new Error('Refusing to erase a production database');
await migrate(config.DATABASE_URL);
const { db } = createDb(config.DATABASE_URL, 2);
await db.transaction().execute(async (trx) => {
  await sql`TRUNCATE users, rate_limits, idempotency_keys CASCADE`.execute(trx);
  await saveSettings(trx, { ...CLINIC, timezone: process.argv[2] ?? CLINIC.timezone });
  await seedDemo(trx, new Date());
  await publish(trx, { event: { type: 'resync' } });
});
await db.destroy();
console.log('Demo data reset');
