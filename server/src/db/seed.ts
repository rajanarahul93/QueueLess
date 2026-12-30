import type { Role } from '@queueless/shared';
import { hashPassword } from '../core/crypto.ts';
import type { Db } from './types.ts';

/** Public demo password. Seeding is refused when APP_ENV is production. */
export const DEMO_PASSWORD = 'queueless-demo';

const ACCOUNTS: { role: Role; name: string; email: string }[] = [
  { role: 'admin', name: 'Nandini Rao', email: 'admin@demo.test' },
  { role: 'receptionist', name: 'Farah Sheikh', email: 'reception@demo.test' },
  { role: 'patient', name: 'Arjun Menon', email: 'patient@demo.test' },
];

export async function seedDemo(db: Db): Promise<void> {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  await db
    .insertInto('users')
    .values(
      ACCOUNTS.map(({ role, name, email }) => ({
        role,
        email,
        full_name: name,
        phone: '+91 80 5550 0100',
        password_hash: passwordHash,
      })),
    )
    .execute();
}
