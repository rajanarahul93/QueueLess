import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DEMO_PASSWORD } from '@queueless/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { seedDemo } from '../../src/db/seed.ts';
import { createHarness, type Harness } from '../harness.ts';
import { urlFor } from '../database.ts';

const PUBLIC = { APP_ENV: 'demo', PUBLIC_URL: 'https://demo.example', APP_SECRET: 'a'.repeat(32) };

let h: Harness;
let admin: string;
let patientId: string;
beforeAll(async () => {
  h = await createHarness(undefined, PUBLIC);
  await h.ctx.db.transaction().execute((trx) => seedDemo(trx, h.now()));
  admin = await h.login('admin@demo.test', DEMO_PASSWORD);
  const patient = await h.login('patient@demo.test', DEMO_PASSWORD);
  patientId = (await h.call('GET', '/api/auth/me', { as: patient })).body.user.id;
});
afterAll(() => h.close());

const reset = (env: Record<string, string>) =>
  promisify(execFile)(process.execPath, ['server/src/db/reset-cli.ts'], {
    env: { ...process.env, ...PUBLIC, DATABASE_URL: urlFor(h.database), ...env },
  });

describe('a public demo', () => {
  it('is announced to the web app', async () => {
    expect((await h.call('GET', '/api/clinic')).body.publicDemo).toBe(true);
  });

  it('refuses password changes, reset links and switching off accounts, with a clear message', async () => {
    const { body: doctors } = await h.call('GET', '/api/doctors');
    const { fullName, specialty, bio, room, tokenPrefix, slotMinutes, feeInr } = doctors[4];
    const doctor = { fullName, specialty, bio, room, tokenPrefix, slotMinutes, feeInr, isActive: false };
    const user = { fullName: 'Arjun Menon', phone: '+91 80 5550 0100', isActive: false };
    const refused = await Promise.all([
      h.call('POST', '/api/auth/password', {
        as: admin,
        body: { currentPassword: DEMO_PASSWORD, newPassword: 'taken over now' },
      }),
      h.call('POST', `/api/users/${patientId}/reset-link`, { as: admin }),
      h.call('PUT', `/api/users/${patientId}`, { as: admin, body: user }),
      h.call('PUT', `/api/doctors/${doctors[4].id}`, { as: admin, body: doctor }),
    ]);
    for (const res of refused) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('public_demo');
      expect(res.body.error.message).toContain('turned off in the public demo');
    }
    await h.login('admin@demo.test', DEMO_PASSWORD);
    // Everything else about an account can still be tried out.
    const edit = await h.call('PUT', `/api/users/${patientId}`, { as: admin, body: { ...user, isActive: true } });
    expect(edit.status).toBe(200);
  });

  it('does not let one visitor’s failed logins lock out the others', async () => {
    const attempt = (ip: string, password: string) =>
      h.call('POST', '/api/auth/login', {
        body: { email: 'reception@demo.test', password },
        headers: { 'x-forwarded-for': ip },
      });
    for (let i = 0; i < 10; i++) expect((await attempt('203.0.113.1', 'wrong')).status).toBe(401);
    expect((await attempt('203.0.113.1', DEMO_PASSWORD)).status).toBe(429);
    expect((await attempt('203.0.113.2', DEMO_PASSWORD)).status).toBe(200);
  });

  it('is put back by a reset, settings included, which production refuses', async () => {
    const original = (await h.call('GET', '/api/clinic')).body;
    const changed = { ...original, name: 'Changed by a visitor', emergencyNumber: '999' };
    expect((await h.call('PUT', '/api/clinic', { as: admin, body: changed })).status).toBe(200);
    await expect(reset({ APP_ENV: 'production' })).rejects.toThrow('Refusing to erase a production database');
    expect((await h.call('GET', '/api/clinic')).body.name).toBe('Changed by a visitor');
    await reset({});
    expect((await h.call('GET', '/api/clinic')).body).toEqual(original);
    await h.login('admin@demo.test', DEMO_PASSWORD);
  });
});

it('requires a unique secret for every https address, and shows the demo extras only in demo mode', () => {
  const { APP_SECRET, ...noSecret } = PUBLIC;
  for (const APP_ENV of ['development', 'test', 'demo', 'production'])
    expect(() => loadConfig({ ...noSecret, APP_ENV })).toThrow('unique APP_SECRET');
  expect(() => loadConfig({ ...noSecret, PUBLIC_URL: 'HTTPS://demo.example' })).toThrow();
  expect(loadConfig({ ...PUBLIC, APP_SECRET }).publicDemo).toBe(true);
  expect(loadConfig({ ...PUBLIC, APP_ENV: 'production' }).publicDemo).toBe(false);
  expect(loadConfig({ APP_ENV: 'demo' }).publicDemo).toBe(false);
});
