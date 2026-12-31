import { afterAll, beforeAll, expect, it } from 'vitest';
import { createHarness, type Harness } from '../harness.ts';

let h: Harness;
beforeAll(async () => void (h = await createHarness()));
afterAll(() => h.close());

/** Everything a visitor may call without logging in. A new route must be protected or added here on purpose. */
const PUBLIC = [
  'GET /api/auth/me',
  'GET /api/clinic',
  'GET /api/display',
  'GET /api/doctors',
  'GET /api/doctors/{id}/slots',
  'GET /api/track/{token}',
  'POST /api/auth/login',
  'POST /api/auth/logout',
  'POST /api/auth/reset',
  'POST /api/auth/signup',
  'POST /api/chat',
];

it('protects every route that is not deliberately public', async () => {
  const { paths } = h.app.swagger() as { paths: Record<string, Record<string, unknown>> };
  const routes = Object.entries(paths).flatMap(([path, methods]) =>
    Object.keys(methods).map((m) => ({ method: m.toUpperCase(), path })),
  );
  expect(routes.length).toBeGreaterThan(40);
  const open: string[] = [];
  for (const { method, path } of routes) {
    const url = path.replace(/\{\w+\}/g, '00000000-0000-4000-8000-000000000000');
    const res = await h.app.inject({ method: method as 'GET', url, ...(method === 'GET' ? {} : { payload: {} }) });
    // The login check comes before the body is read, so a guest learns nothing about its fields.
    if (res.statusCode !== 401) open.push(`${method} ${path}`);
  }
  expect(open.sort()).toEqual(PUBLIC);
});
