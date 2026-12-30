import type { LiveEvent } from '@queueless/shared';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp } from '../../src/app.ts';
import { sql } from 'kysely';
import { addDoctor, createHarness, type Harness } from '../harness.ts';

let h: Harness;
let second: Awaited<ReturnType<typeof buildApp>>;
let ports: [number, number];
beforeAll(async () => {
  h = await createHarness('2027-01-04T04:30:00Z');
  second = await buildApp({ ...h.ctx.config, INSTANCE_ID: 'second' }, () => h.now());
  await h.app.listen({ port: 0, host: '127.0.0.1' });
  await second.app.listen({ port: 0, host: '127.0.0.1' });
  ports = [h.app, second.app].map((a) => (a.server.address() as AddressInfo).port) as [number, number];
});
afterAll(async () => {
  await second.app.close();
  await h.close();
});

function connect(port: number, headers: Record<string, string> = {}) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/live`, { headers });
  const events: LiveEvent[] = [];
  const waiters = new Set<() => void>();
  socket.on('message', (data) => {
    events.push(JSON.parse(String(data)) as LiveEvent);
    waiters.forEach((w) => w());
  });
  const until = (type: LiveEvent['type'], ms = 5000) =>
    new Promise<LiveEvent>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No "${type}" event within ${ms} ms`)), ms);
      const check = () => {
        const found = events.find((e) => e.type === type);
        if (!found) return;
        clearTimeout(timer);
        waiters.delete(check);
        resolve(found);
      };
      waiters.add(check);
      check();
    });
  return { socket, events, until };
}

describe('live updates', () => {
  it('reach a browser on one instance when the change is made through the other', async () => {
    const doctor = await addDoctor(h);
    const reception = await h.user('receptionist');
    const onSecond = connect(ports[1]);
    expect(await onSecond.until('hello')).toEqual({ type: 'hello', userId: null });

    const res = await h.call('POST', '/api/queue/walk-ins', {
      as: reception.cookie,
      body: { doctorId: doctor.id, patientName: 'Asha Pillai' },
    });
    expect(res.status).toBe(201);
    expect(await onSecond.until('queue')).toEqual({ type: 'queue', doctorId: doctor.id, version: 1 });
    expect(JSON.stringify(onSecond.events)).not.toContain('Asha');
    onSecond.socket.close();
  });

  it('are not sent when the change is rolled back', async () => {
    const doctor = await addDoctor(h);
    const client = connect(ports[1]);
    await client.until('hello');
    expect((await h.call('POST', '/api/queue/call-next', { as: doctor.cookie })).status).toBe(409);
    await expect(client.until('queue', 400)).rejects.toThrow('No "queue"');
    client.socket.close();
  });

  it('tell clients to resync after the database listener drops', async () => {
    const client = connect(ports[1]);
    await client.until('hello');
    await sql`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = current_database() AND query LIKE 'LISTEN%'`.execute(h.ctx.db);
    await client.until('resync');

    const doctor = await addDoctor(h);
    const reception = await h.user('receptionist');
    await h.call('POST', '/api/queue/walk-ins', {
      as: reception.cookie,
      body: { doctorId: doctor.id, patientName: 'After Outage' },
    });
    await client.until('queue');
    client.socket.close();
  });

  it('refuse a connection from another site and close it, so it cannot block shutdown', async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${ports[0]}/api/live`, {
      headers: { origin: 'https://evil.example' },
    });
    const status = await new Promise((resolve) => {
      socket.on('unexpected-response', (_req, res) => {
        res.resume();
        res.on('close', () => resolve(res.statusCode));
      });
      socket.on('open', () => resolve('open'));
      socket.on('error', () => undefined);
    });
    expect(status).toBe(403);
  });

  it('close cleanly on shutdown so browsers reconnect elsewhere', async () => {
    const third = await buildApp(h.ctx.config, () => h.now());
    await third.app.listen({ port: 0, host: '127.0.0.1' });
    const client = connect((third.app.server.address() as AddressInfo).port);
    await client.until('hello');
    const closed = new Promise((resolve) => client.socket.on('close', resolve));
    await third.app.close();
    expect(await closed).toBe(1012);
  });
});
