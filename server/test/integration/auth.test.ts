import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, PASSWORD, type Harness } from '../harness.ts';

let h: Harness;
beforeAll(async () => void (h = await createHarness()));
afterAll(() => h.close());

const signup = (email: string) => ({ fullName: 'Meera Nair', email, phone: '+91 98450 00001', password: PASSWORD });

describe('accounts and sessions', () => {
  it('signs up, stores a hash and never returns it', async () => {
    const res = await h.call('POST', '/api/auth/signup', { body: signup(' Meera@Example.test ') });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ email: 'meera@example.test', role: 'patient' });
    expect(JSON.stringify(res.body)).not.toContain('argon2');
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const row = await h.ctx.db
      .selectFrom('users')
      .select('password_hash')
      .where('email', '=', 'meera@example.test')
      .executeTakeFirstOrThrow();
    expect(row.password_hash).toMatch(/^\$argon2id\$/);
  });

  it('rejects a duplicate email, a weak password and a role in the body', async () => {
    expect((await h.call('POST', '/api/auth/signup', { body: signup('meera@example.test') })).status).toBe(409);
    const weak = await h.call('POST', '/api/auth/signup', { body: { ...signup('a@example.test'), password: 'short' } });
    expect(weak.status).toBe(400);
    expect(weak.body.error.details[0].field).toBe('password');
    const sneaky = await h.call('POST', '/api/auth/signup', { body: { ...signup('b@example.test'), role: 'admin' } });
    expect(sneaky.body.role).toBe('patient');
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const wrong = await h.call('POST', '/api/auth/login', { body: { email: 'meera@example.test', password: 'nope' } });
    const unknown = await h.call('POST', '/api/auth/login', {
      body: { email: 'ghost@example.test', password: 'nope' },
    });
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
  });

  it('revokes the session on logout and expires it with time', async () => {
    const user = await h.user('receptionist');
    expect((await h.call('GET', '/api/auth/me', { as: user.cookie })).body.user.role).toBe('receptionist');
    await h.call('POST', '/api/auth/logout', { as: user.cookie });
    expect((await h.call('GET', '/api/auth/me', { as: user.cookie })).body.user).toBeNull();

    const cookie = await h.login(user.email);
    const before = h.now().toISOString();
    h.advance(12 * 60 + 1);
    expect((await h.call('GET', '/api/auth/me', { as: cookie })).body.user).toBeNull();
    h.setNow(before);
  });

  it('limits repeated failures per account, then recovers', async () => {
    const user = await h.user('patient');
    const attempt = (password: string) => h.call('POST', '/api/auth/login', { body: { email: user.email, password } });
    for (let i = 0; i < 10; i++) expect((await attempt('wrong')).status).toBe(401);
    const blocked = await attempt(PASSWORD);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    h.advance(16);
    expect((await attempt(PASSWORD)).status).toBe(200);
  });

  it('does not count successful logins towards the limit', async () => {
    const user = await h.user('patient');
    for (let i = 0; i < 12; i++) await h.login(user.email);
  });

  it('blocks writes that come from another origin', async () => {
    const res = await h.call('POST', '/api/auth/logout', {
      headers: { origin: 'https://evil.example', host: 'localhost:8088' },
    });
    expect(res.status).toBe(403);
  });
});

describe('admin account management', () => {
  it('creates staff with a link that works exactly once', async () => {
    const admin = await h.user('admin');
    const created = await h.call('POST', '/api/users', {
      as: admin.cookie,
      body: { fullName: 'Ravi Kumar', email: 'ravi@example.test', phone: '+91 98450 00002', role: 'receptionist' },
    });
    expect(created.status).toBe(201);
    const token = created.body.resetLink.url.split('#')[1];
    const attempts = await Promise.all(
      [1, 2].map(() => h.call('POST', '/api/auth/reset', { body: { token, password: 'a brand new password' } })),
    );
    expect(attempts.map((a) => a.status).sort()).toEqual([200, 422]);
    await h.login('ravi@example.test', 'a brand new password');
  });

  it('ends sessions when a user is deactivated, and protects the admin from locking themselves out', async () => {
    const admin = await h.user('admin');
    const staff = await h.user('receptionist');
    const body = { fullName: 'Gone Now', phone: '+91 98450 00003', isActive: false };
    expect((await h.call('PUT', `/api/users/${staff.id}`, { as: admin.cookie, body })).status).toBe(200);
    expect((await h.call('GET', '/api/auth/me', { as: staff.cookie })).body.user).toBeNull();
    expect((await h.call('PUT', `/api/users/${admin.id}`, { as: admin.cookie, body })).status).toBe(409);
  });

  it.each(['patient', 'receptionist', 'doctor'] as const)('refuses admin endpoints to a %s', async (role) => {
    const user = await h.user(role);
    for (const url of ['/api/users', '/api/audit']) {
      expect((await h.call('GET', url, { as: user.cookie })).status).toBe(403);
    }
    expect((await h.call('GET', '/api/users')).status).toBe(401);
  });

  it('keeps the audit log append-only', async () => {
    await expect(h.ctx.db.deleteFrom('audit_log').execute()).rejects.toThrow('append-only');
  });
});

describe('settings and health', () => {
  it('lets anyone read clinic details but only an admin change them, and hides the display key', async () => {
    const settings = await h.call('GET', '/api/clinic');
    expect(settings.body.timezone).toBe('Asia/Kolkata');
    expect(settings.body.displayKey).toBeUndefined();
    const patient = await h.user('patient');
    expect((await h.call('PUT', '/api/clinic', { as: patient.cookie, body: settings.body })).status).toBe(403);
    const admin = await h.user('admin');
    const body = { ...settings.body, graceMinutes: 15 };
    expect((await h.call('PUT', '/api/clinic', { as: admin.cookie, body })).body.graceMinutes).toBe(15);
    expect(
      (await h.call('PUT', '/api/clinic', { as: admin.cookie, body: { ...body, timezone: 'Mars/Base' } })).status,
    ).toBe(400);
  });

  it('reports readiness', async () => {
    expect((await h.call('GET', '/health/ready')).body.status).toBe('ok');
  });
});
