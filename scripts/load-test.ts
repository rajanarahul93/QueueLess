/**
 * Load test against the running Docker stack, through nginx and both API instances.
 * 200 live connections stay open throughout, first with steady mixed traffic, then at full speed.
 * It changes demo data, so it resets the demo before and after. Prints Markdown for the README.
 */
import autocannon from 'autocannon';
import { execFileSync } from 'node:child_process';
import { cpus, totalmem, type } from 'node:os';

const BASE = process.env.BASE_URL ?? 'http://localhost:8088';
const SOCKETS = 200;
const reset = () => execFileSync('npm', ['run', '--silent', 'demo:reset'], { stdio: 'ignore' });

async function login(email: string): Promise<string> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'queueless-demo' }),
  });
  if (!res.ok) throw new Error(`Login failed for ${email}: ${res.status}`);
  return res.headers.getSetCookie()[0]!.split(';')[0]!;
}
async function call<T>(
  cookie: string,
  method: string,
  path: string,
  body?: object,
): Promise<{ status: number; body: T }> {
  const res = await fetch(BASE + path, {
    method,
    headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: (await res.json()) as T };
}
const percentile = (values: number[], p: number) =>
  [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * p))] ?? NaN;
const ms = (n: number) => `${n.toFixed(0)} ms`;

reset();
const [reception, doctor, patient, admin] = await Promise.all(
  ['reception', 'thomas', 'patient', 'admin'].map((n) => login(`${n}@demo.test`)),
);
const { body: doctors } = await call<{ id: string; fullName: string }[]>('', 'GET', '/api/doctors');
const target = doctors.find((d) => d.fullName === 'Dr Leela Thomas')!.id;

// ---- Live connections ----
let sentAt = 0;
let waitingFor = 0;
let arrived: number[] = [];
const delays: number[] = [];
let drops = 0;
const sockets = await Promise.all(
  Array.from({ length: SOCKETS }, async () => {
    const socket = new WebSocket(`${BASE.replace('http', 'ws')}/api/live`);
    await new Promise((resolve, reject) => {
      socket.onmessage = resolve; // The server says hello first.
      socket.onerror = () => reject(new Error('A live connection was refused'));
    });
    socket.onmessage = (message) => {
      const event = JSON.parse(String(message.data)) as { type: string; doctorId?: string };
      if (event.type === 'queue' && event.doctorId === target && waitingFor > 0) {
        waitingFor--;
        arrived.push(performance.now() - sentAt);
      }
    };
    socket.onclose = () => drops++;
    return socket;
  }),
);

/** Adds walk-ins one at a time and times how long each takes to reach every open screen. */
let missed = 0;
async function measureLiveUpdates(seconds: number): Promise<void> {
  const end = performance.now() + seconds * 1000;
  for (let i = 0; performance.now() < end; i++) {
    arrived = [];
    waitingFor = SOCKETS;
    sentAt = performance.now();
    const { status } = await call(reception!, 'POST', '/api/queue/walk-ins', {
      doctorId: target,
      patientName: `Load Test ${i}`,
    });
    if (status !== 201) throw new Error(`Walk-in failed: ${status}`);
    await new Promise((r) => setTimeout(r, 1000));
    delays.push(...arrived);
    missed += waitingFor;
    waitingFor = 0;
    // Keep the queue at a realistic length.
    const next = await call<{ id: string }>(doctor!, 'POST', '/api/queue/call-next');
    if (next.status === 200) {
      waitingFor = 0;
      await call(doctor!, 'POST', `/api/queue/${next.body.id}/start`);
      await call(doctor!, 'POST', `/api/queue/${next.body.id}/finish`);
      await new Promise((r) => setTimeout(r, 300));
    }
  }
}

/** Mostly what patients and staff screens reload, with a few heavy admin reports. */
const read = (path: string, cookie = '') => ({ method: 'GET' as const, path, headers: { cookie } });
const requests = [
  ...Array.from({ length: 6 }, () => read('/api/queues/mine', patient)),
  ...Array.from({ length: 4 }, () => read('/api/display')),
  ...Array.from({ length: 3 }, () => read('/api/appointments/mine', patient)),
  ...Array.from({ length: 3 }, () => read('/api/queues', reception)),
  ...Array.from({ length: 2 }, () => read('/api/doctors')),
  read(`/api/doctors/${target}/slots?days=14`),
  read('/api/analytics?days=30', admin),
];
const run = (options: { connections: number; duration: number; overallRate?: number }) =>
  autocannon({ url: BASE, requests, ...options });

const RATE = 150;
const [steady] = await Promise.all([run({ connections: 20, duration: 20, overallRate: RATE }), measureLiveUpdates(20)]);
const full = await run({ connections: 40, duration: 15 });

// ---- One slot, 100 patients at once ----
const patients = await Promise.all(
  Array.from({ length: 50 }, async (_, i) => {
    const res = await fetch(`${BASE}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        fullName: `Race ${i}`,
        email: `race${i}.${Date.now()}@example.test`,
        phone: '+91 98450 00000',
        password: 'queueless-demo',
      }),
    });
    if (res.status !== 201) throw new Error(`Signup failed: ${res.status}`);
    return res.headers.getSetCookie()[0]!.split(';')[0]!;
  }),
);
const { body: days } = await call<{ slots: { startAt: string; available: boolean }[] }[]>(
  '',
  'GET',
  `/api/doctors/${target}/slots?days=31`,
);
const startAt = days
  .flatMap((d) => d.slots)
  .filter((s) => s.available)
  .at(-1)!.startAt;
const attempts = await Promise.all(
  [...patients, ...patients].map((c) => call(c, 'POST', '/api/appointments', { doctorId: target, startAt })),
);
const booked = attempts.filter((a) => a.status === 201).length;
const refused = attempts.filter((a) => a.status === 409).length;

const openAtEnd = sockets.filter((s) => s.readyState === WebSocket.OPEN).length;
const dropped = drops;
sockets.forEach((s) => s.close());
reset();

const row = (name: string, r: autocannon.Result) =>
  `| ${name} | ${r.requests.average.toFixed(0)} requests/s | ${ms(r.latency.p50)} | ${ms(r.latency.p97_5)} | ${ms(r.latency.p99)} | ${r.non2xx + r.errors + r.timeouts} of ${r.requests.total} |`;
console.log(`Machine: ${cpus()[0]!.model}, ${cpus().length} cores, ${Math.round(totalmem() / 2 ** 30)} GB, ${type()}. Load generator and servers on the same machine.

| API traffic, with ${SOCKETS} live connections open | Throughput | Median | 97.5% | 99% | Failed |
| --- | --- | --- | --- | --- | --- |
${row(`Steady, ${RATE} requests/s offered`, steady)}
${row('Full speed, 40 connections', full)}

| Live updates | Result |
| --- | --- |
| Deliveries measured | ${delays.length} (missed: ${missed}) |
| Save to message received, median | ${ms(percentile(delays, 0.5))} |
| Save to message received, 99% | ${ms(percentile(delays, 0.99))} |
| Connections still open at the end | ${openAtEnd} of ${SOCKETS} (dropped: ${dropped}) |

100 simultaneous booking requests for one slot: ${booked} booked, ${refused} refused, ${100 - booked - refused} other.`);
if (
  booked !== 1 ||
  refused !== 99 ||
  missed > 0 ||
  dropped > 0 ||
  steady.non2xx + steady.errors > 0 ||
  full.non2xx + full.errors > 0
) {
  console.error('\nThe load test found failures.');
  process.exit(1);
}
