import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDoctor, createHarness, type Harness } from '../harness.ts';

let h: Harness;
let doctor: Awaited<ReturnType<typeof addDoctor>>;
let reception: Awaited<ReturnType<Harness['user']>>;
beforeAll(async () => {
  h = await createHarness('2027-01-04T02:30:00Z'); // Monday 08:00 in the clinic.
  doctor = await addDoctor(h);
  reception = await h.user('receptionist');
});
beforeEach(() => h.setNow('2027-01-04T02:30:00Z'));
afterAll(() => h.close());

const at = (time: string, date = '2027-01-05') => new Date(`${date}T${time}:00+05:30`).toISOString();
const book = (as: string, startAt: string, doctorId = doctor.id, key?: string) =>
  h.call('POST', '/api/appointments', { as, body: { doctorId, startAt, reason: 'Check-up' }, ...(key ? { key } : {}) });

describe('concurrent booking', () => {
  it('gives one slot to exactly one of 100 simultaneous patients', async () => {
    const patients = await Promise.all(Array.from({ length: 100 }, () => h.user('patient')));
    const results = await Promise.all(patients.map((p) => book(p.cookie, at('10:00'))));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(99);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'slot_taken')).toBe(true);
    const rows = await h.ctx.db
      .selectFrom('appointments')
      .selectAll()
      .where('start_at', '=', new Date(at('10:00')))
      .execute();
    expect(rows).toHaveLength(1);
  });

  it('is refused by the database even when the application checks are bypassed', async () => {
    const [a, b] = [await h.user('patient'), await h.user('patient')];
    const insert = (patientId: string, start: string, end: string) =>
      h.ctx.db
        .insertInto('appointments')
        .values({
          doctor_id: doctor.id,
          patient_id: patientId,
          service_date: '2027-01-05',
          start_at: new Date(at(start)),
          end_at: new Date(at(end)),
          status: 'booked',
          reason: '',
          created_at: h.now(),
          updated_at: h.now(),
        })
        .execute();
    await insert(a.id, '11:00', '11:15');
    await expect(insert(b.id, '11:05', '11:20')).rejects.toMatchObject({
      constraint: 'appointments_doctor_no_overlap',
    });
  });

  it('lets one patient make only one of many simultaneous bookings with a doctor on a day', async () => {
    const patient = await h.user('patient');
    const slots = ['12:00', '12:15', '12:30', '12:45', '13:00'];
    const results = await Promise.all(slots.map((s) => book(patient.cookie, at(s))));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.body.error?.code === 'already_booked')).toHaveLength(4);
  });
});

describe('idempotent retries', () => {
  it('replays the first response and books once, even when retries race', async () => {
    const patient = await h.user('patient');
    const results = await Promise.all(
      Array.from({ length: 5 }, () => book(patient.cookie, at('14:00'), doctor.id, 'retry-key-1')),
    );
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
    expect(results.filter((r) => r.headers['idempotent-replay'])).toHaveLength(4);
  });

  it('rejects a reused key with a different request, and keeps keys separate per user', async () => {
    const [a, b] = [await h.user('patient'), await h.user('patient')];
    expect((await book(a.cookie, at('14:15'), doctor.id, 'shared-key')).status).toBe(201);
    expect((await book(a.cookie, at('14:30'), doctor.id, 'shared-key')).body.error.code).toBe('idempotency_mismatch');
    expect((await book(b.cookie, at('14:30'), doctor.id, 'shared-key')).status).toBe(201);
  });

  it('does not remember a failed attempt', async () => {
    const [a, b] = [await h.user('patient'), await h.user('patient')];
    const first = await book(a.cookie, at('14:45'));
    expect((await book(b.cookie, at('14:45'), doctor.id, 'try-again-1')).status).toBe(409);
    await h.call('POST', `/api/appointments/${first.body.id}/cancel`, { as: a.cookie });
    expect((await book(b.cookie, at('14:45'), doctor.id, 'try-again-1')).status).toBe(201);
  });
});

describe('booking rules', () => {
  it('refuses times that are not real slots', async () => {
    const patient = await h.user('patient');
    for (const time of [at('10:07'), at('18:00'), at('09:00', '2027-01-03'), at('09:00', '2027-03-30')]) {
      expect((await book(patient.cookie, time)).status).toBe(422);
    }
  });

  it('applies the minimum notice to patients but not to reception', async () => {
    const patient = await h.user('patient');
    h.setNow(at('09:50', '2027-01-04'));
    expect((await book(patient.cookie, at('10:00', '2027-01-04'))).status).toBe(409);
    const body = { doctorId: doctor.id, startAt: at('10:00', '2027-01-04'), patientId: patient.id };
    expect((await h.call('POST', '/api/appointments/for-patient', { as: reception.cookie, body })).status).toBe(201);
  });

  it('limits upcoming visits and refuses overlapping visits with two doctors', async () => {
    const patient = await h.user('patient');
    const other = await addDoctor(h);
    expect((await book(patient.cookie, at('09:00', '2027-01-06'))).status).toBe(201);
    expect((await book(patient.cookie, at('09:00', '2027-01-06'), other.id)).body.error.code).toBe('patient_overlap');
    expect((await book(patient.cookie, at('09:00', '2027-01-07'))).status).toBe(201);
    expect((await book(patient.cookie, at('09:00', '2027-01-08'))).status).toBe(201);
    expect((await book(patient.cookie, at('09:00', '2027-01-09'))).body.error.code).toBe('booking_limit');
  });

  it('frees the slot on cancel and holds patients, not reception, to the cutoff', async () => {
    const [a, b] = [await h.user('patient'), await h.user('patient')];
    const visit = await book(a.cookie, at('15:00'));
    expect((await h.call('POST', `/api/appointments/${visit.body.id}/cancel`, { as: a.cookie })).body.status).toBe(
      'cancelled',
    );
    const second = await book(b.cookie, at('15:00'));
    expect(second.status).toBe(201);
    h.setNow(at('14:30'));
    const staff = await h.login(reception.email); // Yesterday's 12-hour staff session has expired.
    const cancelUrl = `/api/appointments/${second.body.id}/cancel`;
    expect((await h.call('POST', cancelUrl, { as: b.cookie })).body.error.code).toBe('past_cutoff');
    expect((await h.call('POST', cancelUrl, { as: staff })).status).toBe(200);
    expect((await h.call('POST', cancelUrl, { as: staff })).body.error.code).toBe('invalid_transition');
  });

  it('reschedules in place, frees the old slot and refuses a taken one', async () => {
    const [a, b] = [await h.user('patient'), await h.user('patient')];
    const visit = await book(a.cookie, at('16:00'));
    await book(b.cookie, at('16:30'));
    const move = (time: string) =>
      h.call('POST', `/api/appointments/${visit.body.id}/reschedule`, { as: a.cookie, body: { startAt: at(time) } });
    expect((await move('16:30')).body.error.code).toBe('slot_taken');
    const moved = await move('16:15');
    expect(moved.body).toMatchObject({ id: visit.body.id, startAt: at('16:15'), status: 'booked' });
    expect((await book((await h.user('patient')).cookie, at('16:00'))).status).toBe(201);
  });
});

describe('permissions', () => {
  it('hides other patients’ visits and blocks the wrong roles', async () => {
    const [owner, stranger] = [await h.user('patient'), await h.user('patient')];
    const visit = await book(owner.cookie, at('09:15'));
    expect((await h.call('POST', `/api/appointments/${visit.body.id}/cancel`, { as: stranger.cookie })).status).toBe(
      404,
    );
    expect((await h.call('POST', `/api/appointments/${visit.body.id}/cancel`, { as: doctor.cookie })).status).toBe(403);
    expect((await h.call('POST', `/api/appointments/${visit.body.id}/cancel`)).status).toBe(401);
    expect((await h.call('GET', '/api/appointments/mine', { as: stranger.cookie })).body).toEqual([]);
    expect((await h.call('GET', '/api/appointments?date=2027-01-05', { as: stranger.cookie })).status).toBe(403);
    expect((await book(reception.cookie, at('09:30'))).status).toBe(403);
  });
});

describe('doctor schedule', () => {
  it('refuses a break over bookings until confirmed, then flags them', async () => {
    const own = await addDoctor(h);
    const patient = await h.user('patient');
    const visit = await book(patient.cookie, at('11:00'), own.id);
    const url = `/api/doctors/${own.id}/exceptions`;
    const body = { kind: 'off', date: '2027-01-05', start: '10:30', end: '11:30', reason: 'Meeting' };
    const refused = await h.call('POST', url, { as: own.cookie, body });
    expect(refused.body.error).toMatchObject({ code: 'bookings_affected', details: [{ id: visit.body.id }] });
    expect((await h.call('GET', `/api/doctors/${own.id}/schedule`, { as: own.cookie })).body.exceptions).toEqual([]);

    const added = await h.call('POST', url, { as: own.cookie, body: { ...body, confirm: true } });
    expect(added.status).toBe(200);
    const mine = () => h.call('GET', '/api/appointments/mine', { as: patient.cookie });
    expect((await mine()).body[0]).toMatchObject({ status: 'booked', needsReschedule: true });
    expect((await h.call('GET', '/api/appointments/needs-reschedule', { as: reception.cookie })).body).toHaveLength(1);

    // The clinic caused the change, so the patient can still move it after the cutoff.
    h.setNow(at('10:20'));
    const moved = await h.call('POST', `/api/appointments/${visit.body.id}/reschedule`, {
      as: patient.cookie,
      body: { startAt: at('12:00') },
    });
    expect(moved.body).toMatchObject({ needsReschedule: false });
  });

  it('never leaves a booking hidden under a break when both happen at once', async () => {
    const own = await addDoctor(h);
    const patient = await h.user('patient');
    const [booking, pause] = await Promise.all([
      book(patient.cookie, at('11:00'), own.id),
      h.call('POST', `/api/doctors/${own.id}/exceptions`, {
        as: own.cookie,
        body: { kind: 'off', date: '2027-01-05', start: '10:30', end: '11:30' },
      }),
    ]);
    expect([booking.status, pause.status].filter((s) => s < 300)).toHaveLength(1);
  });

  it('lets doctors edit only their own schedule and rejects overlapping hours', async () => {
    const other = await addDoctor(h);
    const url = `/api/doctors/${other.id}/schedule`;
    const rules = [{ weekday: 1, start: '09:00', end: '12:00' }];
    expect((await h.call('PUT', url, { as: doctor.cookie, body: { rules } })).status).toBe(403);
    expect((await h.call('PUT', url, { as: other.cookie, body: { rules } })).body.rules).toEqual(rules);
    const overlap = [...rules, { weekday: 1, start: '11:00', end: '13:00' }];
    expect((await h.call('PUT', url, { as: other.cookie, body: { rules: overlap } })).body.error.code).toBe(
      'hours_overlap',
    );
  });

  it('will not deactivate a doctor who still has bookings', async () => {
    const admin = await h.user('admin');
    const own = await addDoctor(h);
    const patient = await h.user('patient');
    const visit = await book(patient.cookie, at('11:15'), own.id);
    const body = {
      fullName: own.fullName,
      specialty: 'ENT',
      bio: '',
      room: '9',
      tokenPrefix: own.tokenPrefix,
      slotMinutes: 15,
      feeInr: 0,
      isActive: false,
    };
    expect((await h.call('PUT', `/api/doctors/${own.id}`, { as: admin.cookie, body })).body.error.code).toBe(
      'has_bookings',
    );
    await h.call('POST', `/api/appointments/${visit.body.id}/cancel`, { as: patient.cookie });
    expect((await h.call('PUT', `/api/doctors/${own.id}`, { as: admin.cookie, body })).body.isActive).toBe(false);
    expect((await h.call('GET', '/api/doctors')).body.map((d: { id: string }) => d.id)).not.toContain(own.id);
  });

  it('lists the next free slot and creates a doctor with a password link', async () => {
    const admin = await h.user('admin');
    const card = (await h.call('GET', '/api/doctors')).body.find((d: { id: string }) => d.id === doctor.id);
    expect(card.nextSlot).toBe(at('09:00', '2027-01-04'));
    const body = {
      fullName: 'Dr New Person',
      email: 'new.doctor@example.test',
      phone: '+91 80 5550 0111',
      specialty: 'ENT',
      bio: '',
      room: '7',
      tokenPrefix: 'zz',
      slotMinutes: 20,
      feeInr: 700,
    };
    const created = await h.call('POST', '/api/doctors', { as: admin.cookie, body });
    expect(created.status).toBe(201);
    expect(created.body.doctor.tokenPrefix).toBe('ZZ');
    expect(
      (await h.call('POST', '/api/doctors', { as: admin.cookie, body: { ...body, email: 'x@example.test' } })).body
        .error.code,
    ).toBe('prefix_taken');
  });
});
