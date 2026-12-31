import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertTestDatabase } from '../../../scripts/test-stack.ts';
import { addDoctor, createHarness, type Harness } from '../harness.ts';

let h: Harness;
let admin: Awaited<ReturnType<Harness['user']>>;
beforeAll(async () => {
  h = await createHarness();
  admin = await h.user('admin');
});
afterAll(() => h.close());

const saveSettings = async (change: object) =>
  h.call('PUT', '/api/clinic', { as: admin.cookie, body: { ...(await h.call('GET', '/api/clinic')).body, ...change } });

describe('numbers people are told to call', () => {
  it.each(['emergencyNumber', 'mentalHealthNumber'])('%s accepts only a phone number', async (field) => {
    for (const bad of ['abc', '112 now', '1+12', '', '+', '11-2']) {
      const res = await saveSettings({ [field]: bad });
      expect(res.status, bad).toBe(400);
      expect(res.body.error.details).toEqual([
        { field, message: 'Use only digits and spaces, with an optional + first' },
      ]);
    }
    for (const good of ['112', '+91 112', '1800 891 4416']) {
      expect((await saveSettings({ [field]: good })).body[field]).toBe(good);
    }
  });
});

describe('validation messages', () => {
  it('are written for people and name the field', async () => {
    const res = await saveSettings({ maxDaysAhead: 0, graceMinutes: 1.5, address: 'x', cancelCutoffMinutes: 9999 });
    expect(res.body.error.message).toBe('Check address: Enter at least 5 characters');
    expect(res.body.error.details).toEqual([
      { field: 'address', message: 'Enter at least 5 characters' },
      { field: 'maxDaysAhead', message: 'Enter 1 or more' },
      { field: 'cancelCutoffMinutes', message: 'Enter 2880 or less' },
      { field: 'graceMinutes', message: 'Enter a whole number' },
    ]);
    const doctor = await addDoctor(h);
    const patient = await h.user('patient');
    const book = (body: object) => h.call('POST', '/api/appointments', { as: patient.cookie, body });
    expect((await book({ doctorId: doctor.id, startAt: 'soon' })).body.error.message).toBe(
      'Check start: Choose a valid date and time',
    );
    expect((await book({ startAt: h.now().toISOString() })).body.error.message).toBe('Check doctor: This is required');
  });

  it('never show the validation library’s own wording on any route', async () => {
    const { paths } = h.app.swagger() as { paths: Record<string, Record<string, unknown>> };
    const cookies = await Promise.all(
      (['patient', 'receptionist', 'doctor'] as const).map(async (r) => (await h.user(r)).cookie),
    );
    const raw = /Invalid|Too (small|big)|expected|received|pattern/;
    for (const [path, methods] of Object.entries(paths)) {
      for (const method of Object.keys(methods).filter((m) => m !== 'get')) {
        for (const body of [
          {},
          { startAt: 1, doctorId: 'x', rules: 3, role: 'x', kind: 'x', date: 'x', fullName: '' },
        ]) {
          for (const as of [admin.cookie, ...cookies]) {
            if (path.includes('/auth/')) continue; // These would end the sessions used here.
            const res = await h.call(method.toUpperCase() as 'POST', path.replace(/\{\w+\}/g, 'x'), { as, body });
            for (const d of (res.status === 400 && res.body.error.details) || []) {
              expect(d.message, `${method} ${path} ${d.field}`).not.toMatch(raw);
            }
          }
        }
      }
    }
  });
});

it('documents the Idempotency-Key header on every write that supports it', () => {
  const { paths } = h.app.swagger() as {
    paths: Record<string, Record<string, { parameters?: { name: string; in: string }[] }>>;
  };
  const without = Object.entries(paths).flatMap(([path, methods]) =>
    Object.entries(methods)
      .filter(([, op]) => !op.parameters?.some((p) => p.in === 'header' && p.name === 'Idempotency-Key'))
      .map(([method]) => `${method.toUpperCase()} ${path}`),
  );
  // Logging in is safe to repeat, and responses with one-time links are deliberately never stored for replay.
  expect(without.filter((r) => !r.startsWith('GET')).sort()).toEqual([
    'POST /api/auth/login',
    'POST /api/auth/logout',
    'POST /api/auth/password',
    'POST /api/auth/reset',
    'POST /api/auth/signup',
    'POST /api/doctors',
    'POST /api/users',
    'POST /api/users/{id}/reset-link',
    'PUT /api/users/{id}',
  ]);
});

it('stops the browser and load tests on a database not marked for testing', async () => {
  const url = await h.app.listen({ port: 0, host: '127.0.0.1' });
  await expect(assertTestDatabase(url)).rejects.toThrow('does not use a test database');
});
