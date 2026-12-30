/** Prepares the database before the API starts: migrations always, demo data only when it is empty. */
import { loadConfig } from '../config.ts';
import { migrate } from './migrate.ts';
import { createDb } from './pool.ts';
import { seedDemo } from './seed.ts';

const config = loadConfig();
const applied = await migrate(config.DATABASE_URL);
console.log(applied.length ? `Applied migrations: ${applied.join(', ')}` : 'Database is up to date');

if (config.APP_ENV === 'demo' || config.APP_ENV === 'development') {
  const { db } = createDb(config.DATABASE_URL, 2);
  const existing = await db.selectFrom('users').select('id').limit(1).executeTakeFirst();
  if (!existing) {
    await db.transaction().execute((trx) => seedDemo(trx, new Date()));
    console.log('Added demo data');
  }
  await db.destroy();
}
