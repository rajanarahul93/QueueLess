import { expect, test } from './helpers.ts';

test('common health check addresses report the API, not the web page', async ({ request }) => {
  for (const path of ['/health', '/healthz', '/livez', '/readyz', '/health/live', '/health/ready']) {
    const res = await request.get(path);
    expect(res.headers()['content-type'], path).toContain('application/json');
    expect(await res.json(), path).toMatchObject({ status: 'ok' });
  }
});
