/**
 * Measures each main endpoint against a realistic amount of data, on the test stack only.
 * `node scripts/benchmark.ts [name]` writes .tmp/benchmark-<name>.json and prints Markdown.
 * `--memory` adds a 10-minute run at a steady rate and records each server's memory.
 */
import autocannon from 'autocannon';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { startTestStack, stopTestStack, TEST_URL } from './test-stack.ts';

const args = process.argv.slice(2);
const name = args.find((a) => !a.startsWith('--')) ?? 'run';
const SECONDS = 4;
const CONNECTIONS = 10;
const uuid = (text: string) => {
  const h = createHash('md5').update(text).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20)}`;
};
const docker = (...a: string[]) => execFileSync('docker', a, { encoding: 'utf8' });

await startTestStack();
const connect = async () => {
  const client = new pg.Client(
    `postgres://queueless:queueless@localhost:${process.env.TEST_DB_PORT ?? '5435'}/queueless_test`,
  );
  await client.connect();
  return client;
};
let db = await connect();
if ((await db.query('SHOW shared_preload_libraries')).rows[0].shared_preload_libraries !== 'pg_stat_statements') {
  await db.query("ALTER SYSTEM SET shared_preload_libraries = 'pg_stat_statements'");
  await db.end();
  docker('restart', 'queueless-test-db-1');
  for (let i = 0; ; i++) {
    const ready = await fetch(`${TEST_URL}/health/ready`).then((r) => r.ok);
    if (ready) break;
    if (i > 60) throw new Error('The database did not come back');
    await new Promise((r) => setTimeout(r, 500));
  }
  db = await connect();
}
await db.query('CREATE EXTENSION IF NOT EXISTS pg_stat_statements');
await db.query(readFileSync(new URL('./seed-volume.sql', import.meta.url), 'utf8'));
const { rows: volume } = await db.query(
  `SELECT (SELECT count(*)::int FROM appointments) AS appointments, (SELECT count(*)::int FROM queue_entries) AS queue_entries,
    (SELECT count(*)::int FROM audit_log) AS audit_log, (SELECT count(*)::int FROM notifications) AS notifications,
    (SELECT count(*)::int FROM users) AS users, pg_size_pretty(pg_database_size(current_database())) AS size`,
);
console.log('Data:', JSON.stringify(volume[0]));
if (args.includes('--seed-only')) process.exit(0);
process.on('exit', stopTestStack);

const login = async (email: string) => {
  const res = await fetch(`${TEST_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${email}@demo.test`, password: 'queueless-demo' }),
  });
  return res.headers.getSetCookie()[0]!.split(';')[0]!;
};
const [reception, admin] = await Promise.all([login('reception'), login('admin')]);
const patient = (n: number) => `ql_session=volume-${n}`;
const doctorCookie = (n: number) => `ql_session=volume-doctor-${n}`;
const inQueue = patient(20000 + 40 + 5);

type Request = { method?: 'GET' | 'POST'; path: string; cookie?: string; body?: object };
let n = 0;
const json = (r: Request) => ({
  method: r.method ?? 'GET',
  path: r.path,
  headers: { cookie: r.cookie ?? '', ...(r.body ? { 'content-type': 'application/json' } : {}) },
  ...(r.body ? { body: JSON.stringify(r.body) } : {}),
});
const post = (path: string, cookie: string, body: object): Request => ({ method: 'POST', path, cookie, body });

/** Free slots to book, one for each request, so every booking can succeed. */
const { rows: free } = await db.query<{ doctor_id: string; start_at: Date }>(
  `SELECT d.id AS doctor_id, s AS start_at FROM doctors d JOIN users u USING (id),
     generate_series(date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') + interval '2 days 9 hours', now() AT TIME ZONE 'Asia/Kolkata' + interval '29 days', interval '15 min') l,
     LATERAL (SELECT l AT TIME ZONE 'Asia/Kolkata' AS s) x
   WHERE u.email LIKE 'volume.doctor%' AND extract(hour FROM l) BETWEEN 9 AND 16
     AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.doctor_id = d.id AND a.start_at = s)
   ORDER BY md5(d.id::text || s::text)`,
);

const cases: Record<string, () => Request> = {
  'GET /api/auth/me': () => ({ path: '/api/auth/me', cookie: inQueue }),
  'GET /api/clinic': () => ({ path: '/api/clinic' }),
  'GET /api/doctors': () => ({ path: '/api/doctors' }),
  'GET /api/doctors/:id/slots (14 days)': () => ({ path: `/api/doctors/${uuid('d1')}/slots?days=14` }),
  'GET /api/appointments/mine': () => ({ path: '/api/appointments/mine', cookie: patient(1 + (n++ % 20000)) }),
  'GET /api/appointments?date': () => ({ path: `/api/appointments?date=${today}`, cookie: reception }),
  'GET /api/appointments/needs-reschedule': () => ({ path: '/api/appointments/needs-reschedule', cookie: reception }),
  'GET /api/queues (reception)': () => ({ path: '/api/queues', cookie: reception }),
  'GET /api/queues/own (doctor)': () => ({ path: '/api/queues/own', cookie: doctorCookie(1) }),
  'GET /api/queues/own (new doctor)': () => ({ path: '/api/queues/own', cookie: doctorCookie(20) }),
  'GET /api/queues/mine (patient)': () => ({ path: '/api/queues/mine', cookie: inQueue }),
  'GET /api/display': () => ({ path: '/api/display' }),
  'GET /api/notifications': () => ({ path: '/api/notifications', cookie: patient(1 + (n++ % 20000)) }),
  'GET /api/analytics?days=30': () => ({ path: '/api/analytics?days=30', cookie: admin }),
  'GET /api/audit': () => ({ path: '/api/audit', cookie: admin }),
  'GET /api/users': () => ({ path: '/api/users', cookie: admin }),
  'GET /api/patients?q': () => ({ path: '/api/patients?q=shetty%2012', cookie: reception }),
  'POST /api/chat': () =>
    post('/api/chat', patient(1 + (n++ % 20000)), { sessionId: null, text: 'Which doctors are free tomorrow?' }),
  'POST /api/appointments (book)': () => {
    const slot = free[n % free.length]!;
    return post('/api/appointments', patient(1 + (n++ % 19000)), {
      doctorId: slot.doctor_id,
      startAt: slot.start_at.toISOString(),
    });
  },
  'POST /api/queue/walk-ins': () =>
    post('/api/queue/walk-ins', reception!, { doctorId: uuid(`d${1 + (n++ % 20)}`), patientName: 'Benchmark' }),
};
const today = (await db.query("SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date::text AS d")).rows[0].d as string;

const at = (sorted: number[], p: number) =>
  Math.round((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? NaN) * 10) / 10;
async function measure(next: () => Request, seconds = SECONDS) {
  const times: number[] = [];
  const codes: Record<string, number> = {};
  const run = autocannon({
    url: TEST_URL,
    connections: CONNECTIONS,
    duration: seconds,
    requests: [{ setupRequest: (r: object) => ({ ...r, ...json(next()) }) }],
  } as autocannon.Options) as unknown as autocannon.Instance & Promise<autocannon.Result>;
  run.on('response', (_client, status, _bytes, ms) => {
    times.push(ms);
    codes[status] = (codes[status] ?? 0) + 1;
  });
  const result = await run;
  times.sort((a, b) => a - b);
  return {
    p50: at(times, 0.5),
    p95: at(times, 0.95),
    p99: at(times, 0.99),
    perSecond: Math.round(times.length / seconds),
    codes,
    errors: result.errors,
    count: times.length,
  };
}

const results: Record<string, Awaited<ReturnType<typeof measure>> & { queries: number; dbMs: number }> = {};
const only = args.find((a) => a.startsWith('--only='))?.slice(7);
for (const [label, next] of Object.entries(cases)) {
  if (only && !label.includes(only)) continue;
  await measure(next, 1); // Warm up.
  await db.query('SELECT pg_stat_statements_reset()');
  const r = await measure(next);
  const { rows } = await db.query(
    `SELECT sum(calls)::float8 AS calls, sum(total_exec_time)::float8 AS ms FROM pg_stat_statements WHERE query NOT LIKE '%pg_stat_statements%'`,
  );
  results[label] = {
    ...r,
    queries: Math.round((rows[0].calls / r.count) * 10) / 10,
    dbMs: Math.round((rows[0].ms / r.count) * 100) / 100,
  };
}

console.log(
  `\n| Endpoint | p50 | p95 | p99 | Requests/s | Queries | DB time | Statuses |\n| --- | --- | --- | --- | --- | --- | --- | --- |`,
);
for (const [label, r] of Object.entries(results))
  console.log(
    `| ${label} | ${r.p50} | ${r.p95} | ${r.p99} | ${r.perSecond} | ${r.queries} | ${r.dbMs} | ${JSON.stringify(r.codes)} |`,
  );

// Everything at once, to rank queries by the total time they cost.
await db.query('SELECT pg_stat_statements_reset()');
const reads = Object.entries(cases)
  .filter(([label]) => label.startsWith('GET'))
  .map(([, next]) => next);
let turn = 0;
const mixed = await measure(() => reads[turn++ % reads.length]!(), 10);
const { rows: slowest } = await db.query(
  `SELECT round(total_exec_time) AS total_ms, calls::int, round(mean_exec_time::numeric, 2) AS mean_ms, left(regexp_replace(query, '\\s+', ' ', 'g'), 150) AS query
   FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 12`,
);
console.log('\nMixed reads:', JSON.stringify(mixed));
console.table(slowest);

const memory: string[][] = [];
if (args.includes('--memory')) {
  const run = autocannon({
    url: TEST_URL,
    connections: 10,
    duration: 600,
    overallRate: 50,
    requests: [{ setupRequest: (r: object) => ({ ...r, ...json(reads[turn++ % reads.length]!()) }) }],
  } as autocannon.Options);
  const sample = () =>
    memory.push(
      docker(
        'stats',
        '--no-stream',
        '--format',
        '{{.MemUsage}}',
        'queueless-test-api1-1',
        'queueless-test-api2-1',
        'queueless-test-db-1',
      )
        .trim()
        .split('\n')
        .map((l) => l.split(' /')[0]!),
    );
  sample();
  const timer = setInterval(sample, 30_000);
  const r = await run;
  clearInterval(timer);
  sample();
  console.log(
    `\nMemory over 10 minutes at 50 requests/s (${r.non2xx + r.errors} failed of ${r.requests.total}), api1 / api2 / db:`,
  );
  memory.filter((_, i) => i % 4 === 0 || i === memory.length - 1).forEach((m) => console.log(m.join(' / ')));
  const apis = ['queueless-test-api1-1', 'queueless-test-api2-1'];
  console.log(
    'Restarts of api1 and api2:',
    docker('inspect', '-f', '{{.RestartCount}}', ...apis)
      .trim()
      .split('\n'),
  );
}
mkdirSync('.tmp', { recursive: true });
writeFileSync(
  `.tmp/benchmark-${name}.json`,
  JSON.stringify({ volume: volume[0], results, mixed, slowest, memory }, null, 2),
);
await db.end();
process.exit(0);
