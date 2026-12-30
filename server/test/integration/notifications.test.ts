import type { Notification } from '@queueless/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closePastDays, deleteExpired, refreshEstimates } from '../../src/jobs/maintenance.ts';
import { addDoctor, createHarness, type Harness } from '../harness.ts';

const START = '2027-01-04T04:30:00Z'; // Monday 10:00 in the clinic.
let h: Harness;
let reception: Awaited<ReturnType<Harness['user']>>;
let doctor: Awaited<ReturnType<typeof addDoctor>>;
beforeAll(async () => void (h = await createHarness(START)));
beforeEach(async () => {
  h.setNow(START);
  reception = await h.user('receptionist');
  doctor = await addDoctor(h);
});
afterAll(() => h.close());

const at = (time: string) => new Date(`2027-01-04T${time}:00+05:30`).toISOString();
const post = (as: string, url: string, body: object = {}) => h.call('POST', url, { as, body });
const walkIn = (name: string, extra: object = {}) =>
  post(reception.cookie, '/api/queue/walk-ins', { doctorId: doctor.id, patientName: name, ...extra });
const kinds = async (as: string) =>
  (await h.call<Notification[]>('GET', '/api/notifications', { as })).body.map((n) => n.kind).reverse();
const checkedIn = async (time: string) => {
  const patient = await h.user('patient');
  const visit = await post(reception.cookie, '/api/appointments/for-patient', {
    doctorId: doctor.id,
    startAt: at(time),
    patientId: patient.id,
  });
  const entry = await post(reception.cookie, `/api/appointments/${visit.body.id}/check-in`);
  expect(entry.status).toBe(200);
  return { ...patient, entryId: entry.body.id as string, visitId: visit.body.id as string };
};
const next = async () => {
  const called = await post(doctor.cookie, '/api/queue/call-next');
  await post(doctor.cookie, `/api/queue/${called.body.id}/start`);
  h.advance(13);
  await post(doctor.cookie, `/api/queue/${called.body.id}/finish`);
};

describe('queue notifications', () => {
  it('tells a patient once each when they are near, next and called', async () => {
    for (let i = 0; i < 5; i++) await walkIn(`Ahead ${i}`);
    const patient = await checkedIn('11:00');
    const turns = async () => (await kinds(patient.cookie)).filter((k) => k !== 'estimate_changed');
    expect(await turns()).toEqual([]);
    await next(); // Four ahead is still not near.
    expect(await turns()).toEqual([]);
    await next();
    expect(await turns()).toEqual(['near']);
    await next();
    await next();
    expect(await turns()).toEqual(['near']);
    await next();
    expect(await turns()).toEqual(['near', 'next']);
    await post(doctor.cookie, '/api/queue/call-next');
    expect(await turns()).toEqual(['near', 'next', 'called']);
  });

  it('reports a change of ten minutes or more, but not small ones', async () => {
    await walkIn('Ahead 1');
    await walkIn('Ahead 2');
    const patient = await checkedIn('11:00');
    await kinds(patient.cookie);
    h.advance(2);
    await refreshEstimates(h.ctx);
    expect(await kinds(patient.cookie)).toEqual(['near']);
    await walkIn('Emergency', { emergencyReason: 'Severe bleeding' });
    expect(await kinds(patient.cookie)).toEqual(['near', 'estimate_changed']);
  });

  it('notices an overrunning consultation without anyone touching the queue', async () => {
    await walkIn('In the room');
    await walkIn('Ahead');
    const patient = await checkedIn('11:00');
    const called = await post(doctor.cookie, '/api/queue/call-next');
    await post(doctor.cookie, `/api/queue/${called.body.id}/start`);
    h.advance(45);
    // Both instances may run the job at the same moment. The patient still hears about it once.
    await Promise.all([refreshEstimates(h.ctx), refreshEstimates(h.ctx)]);
    const list = (await h.call<Notification[]>('GET', '/api/notifications', { as: patient.cookie })).body;
    expect(list.filter((n) => n.kind === 'estimate_changed')).toHaveLength(1);
    expect(list[0]!.title).toBe('Your wait is longer than expected');
  });

  it('gives waiting patients an estimate that grows down the queue', async () => {
    for (let i = 0; i < 3; i++) await walkIn(`Person ${i}`);
    const { waiting } = (await h.call('GET', '/api/queues/own', { as: doctor.cookie })).body;
    const starts = waiting.map((e: any) => Date.parse(e.estimate.startAt));
    expect(starts[0]).toBeLessThan(starts[1]);
    expect(starts[1]).toBeLessThan(starts[2]);
  });

  it('tells patients when staff change a visit, but not when they do it themselves', async () => {
    const patient = await h.user('patient');
    const visit = await post(reception.cookie, '/api/appointments/for-patient', {
      doctorId: doctor.id,
      startAt: at('15:00'),
      patientId: patient.id,
    });
    await post(patient.cookie, `/api/appointments/${visit.body.id}/reschedule`, { startAt: at('15:30') });
    expect(await kinds(patient.cookie)).toEqual([]);
    await post(reception.cookie, `/api/appointments/${visit.body.id}/reschedule`, { startAt: at('16:00') });
    h.advance(1);
    await post(reception.cookie, `/api/appointments/${visit.body.id}/cancel`);
    expect(await kinds(patient.cookie)).toEqual(['rescheduled', 'cancelled']);
  });

  it('keeps notifications private and lets their owner mark them read', async () => {
    const patient = await checkedIn('10:15');
    const stranger = await h.user('patient');
    expect(await kinds(stranger.cookie)).toEqual([]);
    expect((await h.call('GET', '/api/notifications', { as: reception.cookie })).status).toBe(403);
    await post(stranger.cookie, '/api/notifications/read');
    const mine = async () => (await h.call<Notification[]>('GET', '/api/notifications', { as: patient.cookie })).body;
    expect((await mine())[0]!.readAt).toBeNull();
    await post(patient.cookie, '/api/notifications/read');
    expect((await mine()).every((n) => n.readAt)).toBe(true);
  });
});

describe('maintenance', () => {
  it('settles yesterday’s open visits and keeps unknown lengths out of the statistics', async () => {
    const seen = await checkedIn('10:15');
    const waiting = await checkedIn('10:30');
    const absent = await h.user('patient');
    await post(reception.cookie, '/api/appointments/for-patient', {
      doctorId: doctor.id,
      startAt: at('11:00'),
      patientId: absent.id,
    });
    await post(doctor.cookie, '/api/queue/call-next');
    await post(doctor.cookie, `/api/queue/${seen.entryId}/start`);

    h.setNow('2027-01-05T04:30:00Z');
    await Promise.all([closePastDays(h.ctx), closePastDays(h.ctx)]);
    const status = async (patientId: string) =>
      (
        await h.ctx.db
          .selectFrom('appointments')
          .select('status')
          .where('patient_id', '=', patientId)
          .executeTakeFirstOrThrow()
      ).status;
    expect(await status(seen.id)).toBe('completed');
    expect(await status(waiting.id)).toBe('cancelled');
    expect(await status(absent.id)).toBe('no_show');
    const entry = await h.ctx.db
      .selectFrom('queue_entries')
      .selectAll()
      .where('id', '=', seen.entryId)
      .executeTakeFirstOrThrow();
    expect(entry).toMatchObject({ status: 'completed', auto_closed: true });
    doctor = { ...doctor, cookie: await h.login(doctor.email) };
    expect((await h.call('GET', '/api/queues/own', { as: doctor.cookie })).body.averageMinutes).toBe(15);
  });

  it('deletes expired sessions and old idempotency keys', async () => {
    h.setNow('2027-03-01T04:30:00Z');
    await deleteExpired(h.ctx);
    for (const table of ['sessions', 'idempotency_keys', 'rate_limits'] as const) {
      expect(await h.ctx.db.selectFrom(table).selectAll().execute()).toHaveLength(0);
    }
  });
});
