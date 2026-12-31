/**
 * Breaks parts of the test stack while people are booking, adding walk-ins and watching live updates, then checks
 * that nothing was lost or saved twice. Clients retry the way the web app does, with one Idempotency-Key per action.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { compose, startTestStack, stopTestStack, TEST_URL } from './test-stack.ts';

const SOCKETS = 100;
const docker = (...args: string[]) => execFileSync('docker', args, { stdio: 'pipe' }).toString().trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const connect = async () => {
  const db = new pg.Client(
    `postgres://queueless:queueless@localhost:${process.env.TEST_DB_PORT ?? '5435'}/queueless_test`,
  );
  await db.connect();
  return db;
};

process.on('exit', stopTestStack);
await startTestStack();
let db = await connect();
// Patients with ready-made sessions, so the test does not spend its time checking passwords.
await db.query(`
  INSERT INTO users (email, role, full_name) SELECT 'failure' || g || '@example.test', 'patient', 'Failure ' || g FROM generate_series(1, 3000) g;
  INSERT INTO sessions SELECT sha256(convert_to('failure-' || substr(split_part(email, '@', 1), 8), 'UTF8')), id, now(), now() + interval '1 day'
    FROM users WHERE email LIKE 'failure%';`);
await db.end();
const loggedIn = await fetch(`${TEST_URL}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'reception@demo.test', password: 'queueless-demo' }),
});
const reception = loggedIn.headers.getSetCookie()[0]!.split(';')[0]!;
const doctors = (await (await fetch(`${TEST_URL}/api/doctors`)).json()) as { id: string }[];
const slots: { doctorId: string; startAt: string }[] = [];
for (const { id } of doctors) {
  const days = (await (await fetch(`${TEST_URL}/api/doctors/${id}/slots?days=31`)).json()) as {
    slots: { startAt: string; available: boolean }[];
  }[];
  slots.push(
    ...days.flatMap((d) => d.slots.filter((s) => s.available).map((s) => ({ doctorId: id, startAt: s.startAt }))),
  );
}

// ---- People watching live updates, who reconnect like the web app ----
let stopping = false;
let reconnects = 0;
const lastEvent = Array<number>(SOCKETS).fill(0);
const sockets: WebSocket[] = [];
const watch = (i: number) => {
  const socket = new WebSocket(`${TEST_URL.replace('http', 'ws')}/api/live`);
  sockets[i] = socket;
  socket.onmessage = () => (lastEvent[i] = Date.now());
  socket.onclose = () => {
    if (stopping) return;
    reconnects++;
    setTimeout(() => watch(i), 250 + Math.random() * 500);
  };
};
for (let i = 0; i < SOCKETS; i++) watch(i);

// ---- People booking, adding walk-ins and reading ----
let phase = 'Normal running';
const seen: Record<string, { requests: number; retried: number; failed: number; booked: number; answers: string[] }> =
  {};
/** Three quick tries like the web app. After that a person sees an error and presses the button again. */
async function send(path: string, cookie: string, body?: object): Promise<number> {
  const key = randomUUID();
  const count = (seen[phase] ??= { requests: 0, retried: 0, failed: 0, booked: 0, answers: [] });
  count.requests++;
  for (let press = 0; press < 30; press++) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const status = await fetch(TEST_URL + path, {
        method: body ? 'POST' : 'GET',
        headers: { cookie, ...(body ? { 'content-type': 'application/json', 'idempotency-key': key } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(20_000),
      }).then(
        async (r) => (await r.arrayBuffer(), r.status),
        () => 0,
      );
      if (status !== 0 && status < 500) {
        if (status === 201 && path === '/api/appointments') count.booked++;
        return status;
      }
      count.answers.push(`${path} ${status || 'no answer'}`);
      if (status === 500) count.failed += 1000; // Never expected: a stopped part must not look like our fault.
      if (attempt === 0 && press === 0) count.retried++;
      await sleep(400 * 2 ** attempt);
    }
    if (press === 0) count.failed++;
  }
  throw new Error(`${path} never recovered`);
}
let next = 0;
const booked: { patient: number; slot: number }[] = [];
const refused: number[] = [];
const walkIns: string[] = [];
const other: string[] = [];
const people = Array.from({ length: 16 }, async (_, i) => {
  while (!stopping) {
    if (i < 8) {
      // Two different patients want every slot, so half of these must be refused.
      const n = next++;
      const slot = Math.floor(n / 2);
      if (!slots[slot] || n >= 3000) return;
      const status = await send('/api/appointments', `ql_session=failure-${n + 1}`, slots[slot]);
      if (status === 201) booked.push({ patient: n + 1, slot });
      else if (status === 409) refused.push(n);
      else other.push(`booking ${status}`);
    } else if (i < 10) {
      const patientName = `Failure walk-in ${walkIns.length}-${i}`;
      const status = await send('/api/queue/walk-ins', reception, { doctorId: doctors[i - 8]!.id, patientName });
      if (status === 201) walkIns.push(patientName);
      else other.push(`walk-in ${status}`);
      await sleep(150);
    } else {
      const status = await send(i % 2 ? '/api/display' : '/api/queues', reception);
      if (status !== 200) other.push(`read ${status}`);
    }
    // Slow enough that free slots last until the final failure.
    await sleep(i < 8 ? 150 : 40);
  }
});

const recovered = async () => {
  const start = Date.now();
  for (let good = 0; good < 10;) {
    const ok = await fetch(`${TEST_URL}/api/clinic`, { signal: AbortSignal.timeout(5000) }).then(
      (r) => r.ok,
      () => false,
    );
    good = ok ? good + 1 : 0;
    await sleep(50);
    if (Date.now() - start > 60_000) throw new Error(`${phase}: did not recover in a minute`);
  }
  return Date.now() - start - 500;
};
const times: Record<string, number> = {};
async function fail(name: string, act: () => void) {
  phase = name;
  act();
  times[name] = await recovered();
  await sleep(4000);
}

await sleep(4000);
await fail('One API server killed', () => docker('kill', 'queueless-test-api1-1'));
await fail('Killed server started again', () => docker('start', 'queueless-test-api1-1'));
await fail('PostgreSQL restarted', () => docker('restart', '-t', '5', 'queueless-test-db-1'));
await fail('Every live connection dropped', () => docker('restart', '-t', '1', 'queueless-test-web-1'));
await fail('Both API servers replaced, with new addresses', () => {
  const address = () =>
    docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', 'queueless-test-api1-1');
  const before = address();
  compose('rm', '-sf', 'api1', 'api2');
  // Something else takes the old addresses, as can happen during an update.
  const squatters = [1, 2].map((n) =>
    docker(
      'run',
      '-d',
      '--rm',
      '--network',
      'queueless-test_default',
      '--name',
      `queueless-test-hold${n}`,
      'postgres:17-alpine',
      'sleep',
      '60',
    ),
  );
  try {
    compose('up', '-d', '--no-deps', '--wait', 'api1', 'api2');
  } finally {
    docker('stop', '-t', '0', ...squatters);
  }
  if (address() === before) throw new Error('The addresses did not change, so this proved nothing');
});
stopping = true;
await Promise.all(people);

// ---- Every screen must hear about one last change ----
await sleep(1500);
const lastAt = Date.now();
await send('/api/queue/walk-ins', reception, { doctorId: doctors[0]!.id, patientName: 'Failure last' });
await sleep(1500);
const heard = lastEvent.filter((t) => t >= lastAt).length;
sockets.forEach((s) => s.close());

// ---- What people were told must match what was saved ----
db = await connect();
const saved = await db.query<{ n: number; start_at: Date; doctor_id: string }>(
  `SELECT substr(split_part(u.email, '@', 1), 8)::int AS n, a.start_at, a.doctor_id FROM appointments a JOIN users u ON u.id = a.patient_id
   WHERE u.email LIKE 'failure%' AND a.status = 'booked'`,
);
const names = await db.query<{ patient_name: string }>(
  `SELECT patient_name FROM queue_entries WHERE patient_name LIKE 'Failure walk-in%'`,
);
const doubled = await db.query(
  `SELECT 1 FROM appointments a JOIN appointments b ON a.doctor_id = b.doctor_id AND a.id < b.id
     AND tstzrange(a.start_at, a.end_at) && tstzrange(b.start_at, b.end_at)
   WHERE a.status IN ('booked', 'checked_in', 'completed') AND b.status IN ('booked', 'checked_in', 'completed')`,
);
await db.end();
const key = (n: number, doctor: string, at: string) => `${n} ${doctor} ${at}`;
const savedKeys = saved.rows.map((r) => key(r.n, r.doctor_id, r.start_at.toISOString()));
const toldKeys = booked.map((b) => key(b.patient, slots[b.slot]!.doctorId, slots[b.slot]!.startAt));
const lost =
  toldKeys.filter((k) => !savedKeys.includes(k)).length +
  walkIns.filter((w) => !names.rows.some((r) => r.patient_name === w)).length;
const extra = savedKeys.length - new Set(toldKeys).size + (names.rows.length - new Set(walkIns).size);

console.log(`| Failure, under load | Working again after | Requests | Bookings | Retried by the app | Shown to the user |
| --- | --- | --- | --- | --- | --- |`);
for (const [name, c] of Object.entries(seen))
  console.log(
    `| ${name} | ${times[name] === undefined ? '' : `${(times[name] / 1000).toFixed(1)} s`} | ${c.requests} | ${c.booked} | ${c.retried} | ${c.failed} |`,
  );
console.log(`
${booked.length} bookings confirmed and ${refused.length} refused because the slot was taken. ${walkIns.length} walk-ins confirmed.
Lost: ${lost}. Saved twice or without an answer: ${extra}. Double bookings: ${doubled.rows.length}. Unexpected answers: ${other.length} ${[...new Set(other)].join(', ')}
Live connections: ${reconnects} reconnected, ${heard} of ${SOCKETS} heard the last change.`);
for (const [name, c] of Object.entries(seen)) {
  const tally = Map.groupBy(c.answers, (a) => a);
  if (tally.size) console.log(`${name}: ${[...tally].map(([a, all]) => `${a} ×${all.length}`).join(', ')}`);
}
const untested = Object.entries(seen).filter(([, c]) => c.booked === 0);
const serverErrors = Object.values(seen).some((c) => c.failed >= 1000);
if (untested.length) console.error(`No bookings during: ${untested.map(([name]) => name).join(', ')}`);
if (untested.length || lost || extra || doubled.rows.length || other.length || serverErrors || heard !== SOCKETS) {
  console.error('\nThe failure test found problems.');
  process.exit(1);
}
process.exit(0);
