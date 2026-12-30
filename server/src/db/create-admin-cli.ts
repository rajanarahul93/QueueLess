/** Creates an admin account and prints a one-time link to set its password. For new installations. */
import { CreateStaffBody } from '@queueless/shared';
import { loadConfig } from '../config.ts';
import { SYSTEM } from '../core/context.ts';
import { createUser } from '../modules/accounts/service.ts';
import { createDb } from './pool.ts';

const [fullName, email, phone] = process.argv.slice(2);
const input = CreateStaffBody.safeParse({ fullName, email, phone, role: 'admin' });
if (!input.success) {
  console.error('Usage: create-admin-cli.ts "Full Name" email@example.com "+91 98450 12345"');
  process.exit(1);
}
const config = loadConfig();
const { db } = createDb(config.DATABASE_URL, 2);
const { resetLink } = await db
  .transaction()
  .execute((trx) => createUser({ db: trx, now: new Date(), actor: SYSTEM, config }, input.data));
await db.destroy();
console.log(`Open this link to set the password. It works once:\n${resetLink.url}`);
