import type { Role } from '@queueless/shared';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { hashPassword } from '../src/core/crypto.ts';
import { ADMIN_URL, TEMPLATE, urlFor } from './database.ts';

export const PASSWORD = 'correct horse battery';
const passwordHash = hashPassword(PASSWORD);

export interface Response<T = any> {
  status: number;
  body: T;
  headers: Record<string, unknown>;
}

/** A real app on its own PostgreSQL database, with a clock the test controls. */
export async function createHarness(start = '2027-01-04T03:30:00Z', env: Record<string, string> = {}) {
  const database = `qltest_${randomUUID().slice(0, 8)}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  // CREATE DATABASE needs exclusive use of the template, so parallel files take turns.
  await admin.query('SELECT pg_advisory_lock(7201002)');
  await admin.query(`CREATE DATABASE "${database}" TEMPLATE "${TEMPLATE}"`);
  await admin.query('SELECT pg_advisory_unlock(7201002)');

  let now = new Date(start);
  const config = loadConfig({
    APP_ENV: 'test',
    DATABASE_URL: urlFor(database),
    LOG_LEVEL: 'silent',
    PUBLIC_URL: 'http://localhost:8088',
    ...env,
  });
  const { app, ctx } = await buildApp(config, () => new Date(now));
  await app.ready();

  async function call<T = any>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    options: { as?: string | undefined; body?: unknown; key?: string; headers?: Record<string, string> } = {},
  ): Promise<Response<T>> {
    const res = await app.inject({
      method,
      url,
      headers: {
        ...(options.as ? { cookie: options.as } : {}),
        ...(options.key ? { 'idempotency-key': options.key } : {}),
        ...options.headers,
      },
      ...(options.body === undefined ? {} : { payload: options.body as object }),
    });
    return { status: res.statusCode, body: (res.body ? res.json() : null) as T, headers: res.headers };
  }

  async function login(email: string, password = PASSWORD): Promise<string> {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
    if (res.statusCode !== 200) throw new Error(`login failed: ${res.body}`);
    return `ql_session=${res.cookies[0]!.value}`;
  }

  let counter = 0;
  async function user(role: Role, fullName = `Test ${role} ${++counter}`) {
    const email = `${role}${++counter}@example.test`;
    const row = await ctx.db
      .insertInto('users')
      .values({ email, role, full_name: fullName, phone: '+91 80 5550 0100', password_hash: await passwordHash })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { id: row.id, email, fullName, cookie: await login(email) };
  }

  return {
    app,
    ctx,
    database,
    call,
    login,
    user,
    now: () => new Date(now),
    setNow: (iso: string) => void (now = new Date(iso)),
    advance: (minutes: number) => void (now = new Date(now.getTime() + minutes * 60_000)),
    async close() {
      await app.close();
      await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);
      await admin.end();
    },
  };
}
export type Harness = Awaited<ReturnType<typeof createHarness>>;

let prefix = 0;
/** A doctor working every day from 09:00 to 17:00 clinic time with 15-minute slots. */
export async function addDoctor(h: Harness, options: { slotMinutes?: number; name?: string } = {}) {
  const doctor = await h.user('doctor', options.name);
  const tokenPrefix = String.fromCharCode(65 + (prefix++ % 26));
  await h.ctx.db
    .insertInto('doctors')
    .values({
      id: doctor.id,
      specialty: 'General medicine',
      bio: '',
      room: `Room ${tokenPrefix}`,
      token_prefix: tokenPrefix,
      slot_minutes: options.slotMinutes ?? 15,
      fee_inr: 500,
    })
    .execute();
  await h.ctx.db
    .insertInto('availability_rules')
    .values(
      [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ doctor_id: doctor.id, weekday, start_minute: 540, end_minute: 1020 })),
    )
    .execute();
  return { ...doctor, tokenPrefix };
}
