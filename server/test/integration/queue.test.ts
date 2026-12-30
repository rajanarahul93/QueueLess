import type { DoctorQueue } from '@queueless/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkInCode } from '../../src/modules/checkin/code.ts';
import { addDoctor, createHarness, type Harness } from '../harness.ts';

const START = '2027-01-04T04:30:00Z'; // Monday 10:00 in the clinic.
let h: Harness;
let reception: Awaited<ReturnType<Harness['user']>>;
let doctor: Awaited<ReturnType<typeof addDoctor>>;
beforeAll(async () => {
  h = await createHarness(START);
  reception = await h.user('receptionist');
});
beforeEach(async () => {
  h.setNow(START);
  doctor = await addDoctor(h);
});
afterAll(() => h.close());

const at = (time: string) => new Date(`2027-01-04T${time}:00+05:30`).toISOString();
const post = (as: string, url: string, body: object = {}) => h.call('POST', url, { as, body });
const booked = async (time: string) => {
  const patient = await h.user('patient');
  const res = await post(reception.cookie, '/api/appointments/for-patient', {
    doctorId: doctor.id,
    startAt: at(time),
    patientId: patient.id,
  });
  expect(res.status).toBe(201);
  return { patient, id: res.body.id as string };
};
const walkIn = async (patientName: string, extra: object = {}) => {
  const res = await post(reception.cookie, '/api/queue/walk-ins', { doctorId: doctor.id, patientName, ...extra });
  expect(res.status).toBe(201);
  return res.body as { entry: { id: string; token: string }; tracking: { url: string } };
};
const deskCheckIn = async (id: string) =>
  (await post(reception.cookie, `/api/appointments/${id}/check-in`)).body.id as string;
const queue = async () => (await h.call<DoctorQueue>('GET', '/api/queues/own', { as: doctor.cookie })).body;
const waiting = async () => (await queue()).waiting.map((e) => e.patientName);
const act = (as: string, id: string, action: string) => post(as, `/api/queue/${id}/${action}`);

describe('queue order through the API', () => {
  it('merges booked, late, walk-in and emergency patients, and only includes those checked in', async () => {
    const early = await booked('10:45');
    const late = await booked('10:15');
    await booked('10:30'); // Never checks in, so never appears.
    await deskCheckIn(early.id); // Keeps 10:45.
    h.setNow(at('10:20'));
    await walkIn('Walk-in at 10:20');
    h.setNow(at('10:26')); // 11 minutes late, so placed at 10:26.
    await deskCheckIn(late.id);
    h.setNow(at('10:50'));
    await walkIn('Walk-in at 10:50');
    expect(await waiting()).toEqual([
      'Walk-in at 10:20',
      late.patient.fullName,
      early.patient.fullName,
      'Walk-in at 10:50',
    ]);

    h.setNow(at('10:55'));
    await walkIn('Emergency', { emergencyReason: 'Breathing difficulty' });
    const q = await queue();
    expect(q.waiting[0]).toMatchObject({ patientName: 'Emergency', isEmergency: true, position: 1 });
    expect(q.expected).toHaveLength(1);
    expect((await post(doctor.cookie, '/api/queue/call-next')).body.patientName).toBe('Emergency');
  });

  it('calls nobody when booked patients have not checked in', async () => {
    await booked('10:15');
    h.setNow(at('10:30'));
    expect((await post(doctor.cookie, '/api/queue/call-next')).body.error.code).toBe('queue_empty');
  });

  it('never interrupts a consultation for an emergency', async () => {
    await walkIn('First');
    const called = (await post(doctor.cookie, '/api/queue/call-next')).body;
    await act(doctor.cookie, called.id, 'start');
    await walkIn('Emergency', { emergencyReason: 'Chest pain' });
    expect((await queue()).current?.patientName).toBe('First');
    expect((await post(doctor.cookie, '/api/queue/call-next')).body.error.code).toBe('doctor_busy');
  });

  it('moves patients with a reason, records it, and undoes an emergency to the original place', async () => {
    for (const name of ['One', 'Two', 'Three']) {
      await walkIn(name);
      h.advance(1);
    }
    const [one, , three] = (await queue()).waiting;
    expect(
      (await post(reception.cookie, `/api/queue/${three!.id}/move`, { beforeId: one!.id, reason: '' })).status,
    ).toBe(400);
    expect(
      (
        await post(reception.cookie, `/api/queue/${three!.id}/move`, {
          beforeId: one!.id,
          reason: 'Needs wheelchair van at 11',
        })
      ).status,
    ).toBe(200);
    expect(await waiting()).toEqual(['Three', 'One', 'Two']);
    const log = await h.ctx.db
      .selectFrom('audit_log')
      .selectAll()
      .where('action', '=', 'queue.moved')
      .where('entity_id', '=', three!.id)
      .executeTakeFirstOrThrow();
    expect(log).toMatchObject({ actor_id: reception.id, details: { reason: 'Needs wheelchair van at 11' } });

    const two = (await queue()).waiting[2]!;
    const flag = (isEmergency: boolean) =>
      post(reception.cookie, `/api/queue/${two.id}/emergency`, { isEmergency, reason: 'High fever' });
    await flag(true);
    expect((await waiting())[0]).toBe('Two');
    expect(
      (await post(reception.cookie, `/api/queue/${one!.id}/move`, { beforeId: two.id, reason: 'Try to jump' })).body
        .error.code,
    ).toBe('emergency_order');
    await flag(false);
    expect((await waiting())[0]).toBe('Three');
  });
});

describe('consultation flow', () => {
  it('runs from check-in to completion and keeps both records in step', async () => {
    const visit = await booked('10:15');
    const id = await deskCheckIn(visit.id);
    const called = await post(doctor.cookie, '/api/queue/call-next');
    expect(called.body).toMatchObject({ id, status: 'called' });
    expect((await act(doctor.cookie, id, 'finish')).body.error.code).toBe('invalid_transition');
    h.advance(1);
    expect((await act(doctor.cookie, id, 'start')).body.status).toBe('in_consultation');
    expect((await act(reception.cookie, id, 'no-show')).body.error.code).toBe('invalid_transition');
    h.advance(12);
    expect((await act(doctor.cookie, id, 'finish')).body.status).toBe('completed');
    const mine = await h.call('GET', '/api/appointments/mine', { as: visit.patient.cookie });
    expect(mine.body[0].status).toBe('completed');
    const trail = await h.ctx.db
      .selectFrom('audit_log')
      .select(['from_status', 'to_status'])
      .where('entity_id', '=', id)
      .orderBy('id')
      .execute();
    expect(trail.map((t) => t.to_status)).toEqual(['waiting', 'called', 'in_consultation', 'completed']);
  });

  it('puts a missing patient behind the next one, then marks and restores a no-show', async () => {
    for (const name of ['One', 'Two', 'Three']) {
      await walkIn(name);
      h.advance(1);
    }
    const one = (await post(doctor.cookie, '/api/queue/call-next')).body;
    await act(doctor.cookie, one.id, 'return');
    expect(await waiting()).toEqual(['Two', 'One', 'Three']);
    await act(reception.cookie, one.id, 'no-show');
    expect(await waiting()).toEqual(['Two', 'Three']);
    h.advance(5);
    await act(reception.cookie, one.id, 'restore');
    expect(await waiting()).toEqual(['Two', 'Three', 'One']);
  });

  it('marks a booked patient who never came, then lets reception check them in late', async () => {
    const visit = await booked('10:15');
    const url = `/api/appointments/${visit.id}/no-show`;
    expect((await post(reception.cookie, url)).body.error.code).toBe('not_started');
    h.setNow(at('10:31'));
    expect((await post(reception.cookie, url)).status).toBe(200);
    expect((await h.call('GET', '/api/appointments/mine', { as: visit.patient.cookie })).body[0].status).toBe(
      'no_show',
    );
    await deskCheckIn(visit.id);
    expect((await queue()).waiting[0]).toMatchObject({ patientName: visit.patient.fullName, effectiveAt: at('10:31') });
  });

  it('cancels the booking when a checked-in patient leaves', async () => {
    const visit = await booked('10:15');
    await act(reception.cookie, await deskCheckIn(visit.id), 'leave');
    expect((await h.call('GET', '/api/appointments/mine', { as: visit.patient.cookie })).body[0].status).toBe(
      'cancelled',
    );
  });
});

describe('simultaneous staff actions', () => {
  it('calls one patient when call-next is sent 20 times at once', async () => {
    for (let i = 0; i < 5; i++) await walkIn(`Patient ${i}`);
    const results = await Promise.all(Array.from({ length: 20 }, () => post(doctor.cookie, '/api/queue/call-next')));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await queue()).waiting).toHaveLength(4);
  });

  it('gives 30 simultaneous walk-ins unique, gap-free tokens', async () => {
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) => walkIn(`Walk-in ${i}`)));
    const numbers = results.map((r) => Number(r.entry.token.split('-')[1])).sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
  });

  it('checks a patient in once when the desk and the patient act together', async () => {
    const visit = await booked('10:15');
    const code = checkInCode(h.ctx.config.APP_SECRET, h.now());
    const results = await Promise.all([
      post(reception.cookie, `/api/appointments/${visit.id}/check-in`),
      post(visit.patient.cookie, '/api/check-in', { code, appointmentId: visit.id }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await queue()).waiting).toHaveLength(1);
  });
});

describe('QR check-in', () => {
  it('accepts a fresh code for the patient’s own visit inside the check-in window', async () => {
    const visit = await booked('11:30');
    const checkIn = (as: string, code = checkInCode(h.ctx.config.APP_SECRET, h.now())) =>
      post(as, '/api/check-in', { code, appointmentId: visit.id });
    expect((await checkIn(visit.patient.cookie)).body.error.code).toBe('too_early');
    h.setNow(at('10:35'));
    expect(
      (await checkIn(visit.patient.cookie, checkInCode(h.ctx.config.APP_SECRET, new Date(at('10:20'))))).body.error
        .code,
    ).toBe('code_expired');
    expect((await checkIn((await h.user('patient')).cookie)).status).toBe(404);
    expect((await checkIn(visit.patient.cookie)).status).toBe(200);
    const [mine] = (await h.call('GET', '/api/queues/mine', { as: visit.patient.cookie })).body;
    expect(mine).toMatchObject({ status: 'waiting', position: 1, patientsAhead: 0, doctorId: doctor.id });
  });
});

describe('permissions and privacy', () => {
  it('keeps staff actions away from patients, guests and other doctors', async () => {
    const { entry } = await walkIn('Private Person');
    const patient = await h.user('patient');
    const other = await addDoctor(h);
    expect((await h.call('GET', '/api/queues', { as: patient.cookie })).status).toBe(403);
    expect((await h.call('GET', '/api/queues', { as: other.cookie })).status).toBe(403);
    expect((await act(patient.cookie, entry.id, 'no-show')).status).toBe(403);
    expect((await act(other.cookie, entry.id, 'no-show')).status).toBe(403);
    expect((await act(reception.cookie, entry.id, 'start')).status).toBe(403);
    expect(
      (await post(doctor.cookie, `/api/queue/${entry.id}/move`, { beforeId: null, reason: 'Because' })).status,
    ).toBe(403);
    expect((await h.call('POST', '/api/queue/call-next')).status).toBe(401);
  });

  it('shows a walk-in only their own place, through a link that cannot be guessed', async () => {
    await walkIn('Someone Else');
    const { entry, tracking } = await walkIn('Link Owner');
    const token = tracking.url.split('/track/')[1]!;
    const res = await h.call('GET', `/api/track/${token}`);
    expect(res.body).toMatchObject({ token: entry.token, position: 2, patientsAhead: 1 });
    expect(JSON.stringify(res.body)).not.toMatch(/Someone|Owner/);
    expect((await h.call('GET', `/api/track/${entry.id}.${'a'.repeat(32)}`)).status).toBe(404);
    expect((await h.call('GET', '/api/track/nonsense')).status).toBe(404);
  });
});
