/** Faults found in the backend review. Each test failed before its fix. See docs/BACKEND_REVIEW.md. */
import { sql } from 'kysely';
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePastDays, deleteExpired } from '../../src/jobs/maintenance.ts';
import { checkInCode } from '../../src/modules/checkin/code.ts';
import { startBus } from '../../src/realtime/bus.ts';
import { addDoctor, createHarness, PASSWORD, type Harness } from '../harness.ts';

let h: Harness;
let reception: { cookie: string };
let admin: { cookie: string };
beforeAll(async () => {
  h = await createHarness('2027-01-04T04:30:00Z'); // 10:00 at the clinic.
  reception = await h.user('receptionist');
  admin = await h.user('admin');
});
afterAll(() => h.close());

/** Books one 15-minute slot after another, from 09:00 each day, each for a new patient. */
const fillDays = (doctorId: string, from: string, count: number) =>
  sql`WITH people AS (
      INSERT INTO users (email, role, full_name) SELECT gen_random_uuid() || '@example.test', 'patient', 'Patient ' || g
      FROM generate_series(0, ${count - 1}::int) g RETURNING id, (split_part(full_name, ' ', 2))::int AS i)
    INSERT INTO appointments (doctor_id, patient_id, service_date, start_at, end_at, status, created_at, updated_at)
    SELECT ${doctorId}, id, day, start_at, start_at + interval '15 min', 'booked', now(), now()
    FROM people, LATERAL (SELECT ${from}::date + i / 32 AS day) d,
      LATERAL (SELECT (day + time '09:00' + (i % 32) * interval '15 min') AT TIME ZONE 'Asia/Kolkata' AS start_at) s`.execute(
    h.ctx.db,
  );
const walkIn = (doctorId: string, patientName = 'Asha Pillai') =>
  h.call('POST', '/api/queue/walk-ins', { as: reception.cookie, body: { doctorId, patientName } });

describe('large amounts of data', () => {
  it('saves a schedule change that affects hundreds of patients', async () => {
    const doctor = await addDoctor(h);
    await fillDays(doctor.id, '2027-01-05', 220);
    const res = await h.call('PUT', `/api/doctors/${doctor.id}/schedule`, {
      as: doctor.cookie,
      body: { rules: [], confirm: true },
    });
    expect(res.status).toBe(200);
    const told = await h.ctx.db.selectFrom('notifications').select('id').execute();
    expect(told).toHaveLength(220);
  });

  it('shows reception every patient expected on a day, not just the first 200', async () => {
    const doctors = await Promise.all(Array.from({ length: 8 }, () => addDoctor(h)));
    for (const doctor of doctors) await fillDays(doctor.id, '2027-01-04', 30);
    const queues = await h.call('GET', '/api/queues', { as: reception.cookie });
    const expected = queues.body.flatMap((q: { expected: unknown[] }) => q.expected);
    expect(expected).toHaveLength(240);
    const day = await h.call('GET', '/api/appointments?date=2027-01-04', { as: reception.cookie });
    expect(day.body).toHaveLength(240);
  });

  it('finds a doctor’s next free slot when the first week is full', async () => {
    const doctor = await addDoctor(h);
    await fillDays(doctor.id, '2027-01-04', 32 * 10);
    const cards = await h.call('GET', '/api/doctors');
    const card = cards.body.find((d: { id: string }) => d.id === doctor.id);
    expect(card.nextSlot).toBe('2027-01-14T03:30:00.000Z');
  });
});

describe('switching off a doctor', () => {
  const edit = (doctor: { id: string; fullName: string }) =>
    h.call('PUT', `/api/users/${doctor.id}`, {
      as: admin.cookie,
      body: { fullName: doctor.fullName, phone: '+91 80 5550 0100', isActive: false },
    });

  it('is refused while patients are waiting, and then nobody new can join', async () => {
    const doctor = await addDoctor(h);
    const { body } = await walkIn(doctor.id);
    expect(await edit(doctor)).toMatchObject({ status: 409, body: { error: { code: 'has_queue' } } });
    await h.call('POST', `/api/queue/${body.entry.id}/leave`, { as: reception.cookie });
    expect((await edit(doctor)).status).toBe(200);
    expect((await walkIn(doctor.id)).status).toBe(404);
  });

  it('never strands a patient who is added at the same moment', async () => {
    for (let i = 0; i < 5; i++) {
      const doctor = await addDoctor(h);
      const [added, off] = await Promise.all([walkIn(doctor.id), edit(doctor)]);
      expect([added.status, off.status].sort()).not.toEqual([200, 201]);
    }
  });

  it('does not deadlock with another edit of the same doctor', async () => {
    const doctor = await addDoctor(h);
    const details = { specialty: 'General', bio: '', room: 'R', tokenPrefix: 'QQ', slotMinutes: 15, feeInr: 1 };
    for (let i = 0; i < 10; i++) {
      const both = await Promise.all([
        edit(doctor),
        h.call('PUT', `/api/doctors/${doctor.id}`, {
          as: admin.cookie,
          body: { fullName: doctor.fullName, isActive: false, ...details },
        }),
      ]);
      expect(both.map((r) => r.status)).toEqual([200, 200]);
    }
  });
});

describe('unusual input', () => {
  it('is refused with a clear message instead of a server error', async () => {
    const doctor = await addDoctor(h);
    const patient = await h.user('patient');
    const book = (startAt: string) =>
      h.call('POST', '/api/appointments', { as: patient.cookie, body: { doctorId: doctor.id, startAt } });
    const answers = await Promise.all([
      walkIn(doctor.id, 'As\u0000ha'),
      h.call('GET', '/api/patients?q=%00%00a', { as: reception.cookie }),
      book('9999-12-31T23:59:00Z'),
      book('0000-01-01T00:00:00Z'),
      h.call('GET', '/api/appointments?date=0000-01-01', { as: reception.cookie }),
      h.call('GET', `/api/doctors/${doctor.id}/slots?from=9999-12-31`),
    ]);
    expect(answers.map((r) => [r.status, r.body.error?.code])).toEqual(answers.map(() => [400, 'invalid_input']));
  });

  it('gives no tracking link for a patient who is not in a queue', async () => {
    const res = await h.call('GET', `/api/queue/${randomUUID()}/tracking-link`, { as: reception.cookie });
    expect(res.status).toBe(404);
  });
});

describe('passwords', () => {
  const change = (cookie: string, currentPassword: string) =>
    h.call('POST', '/api/auth/password', {
      as: cookie,
      body: { currentPassword, newPassword: 'a different password' },
    });

  it('cannot be guessed through the change-password form', async () => {
    const { cookie } = await h.user('receptionist');
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await change(cookie, `guess ${i}`)).status);
    expect(statuses).toEqual([...Array<number>(10).fill(422), 429]);
  });

  it('leave no session behind that was opened with the old one', async () => {
    const patient = await h.user('patient');
    // Holds the account, so the login has checked the password but cannot continue until it has changed.
    let login: Promise<{ statusCode: number }>;
    await h.ctx.db.transaction().execute(async (trx) => {
      await sql`UPDATE users SET password_hash = 'changed' WHERE id = ${patient.id}`.execute(trx);
      const payload = { email: patient.email, password: PASSWORD };
      login = h.app.inject({ method: 'POST', url: '/api/auth/login', payload }).then((r) => r);
      await new Promise((r) => setTimeout(r, 500));
      await sql`DELETE FROM sessions WHERE user_id = ${patient.id}`.execute(trx);
    });
    expect((await login!).statusCode).toBe(401);
    const left = await h.ctx.db.selectFrom('sessions').selectAll().where('user_id', '=', patient.id).execute();
    expect(left).toHaveLength(0);
  });
});

describe('time', () => {
  it('does not let the overnight job rewrite a visit that has just been finished', async () => {
    const doctor = await addDoctor(h);
    const started = '2027-01-03T18:00:00.000Z';
    await sql`INSERT INTO queue_days (doctor_id, service_date) VALUES (${doctor.id}, '2027-01-03')`.execute(h.ctx.db);
    const entry = await h.ctx.db
      .insertInto('queue_entries')
      .values({
        doctor_id: doctor.id,
        service_date: '2027-01-03',
        token_number: 1,
        appointment_id: null,
        patient_id: null,
        patient_name: 'Late Patient',
        patient_phone: null,
        reason: '',
        status: 'in_consultation',
        emergency_reason: null,
        effective_at: started,
        order_at: started,
        checked_in_at: started,
        called_at: started,
        started_at: started,
        finished_at: null,
        announced_start_at: null,
      } as never)
      .returning('id')
      .executeTakeFirstOrThrow();
    let job: Promise<void>;
    await h.ctx.db.transaction().execute(async (trx) => {
      await sql`SELECT 1 FROM queue_days WHERE doctor_id = ${doctor.id} FOR UPDATE`.execute(trx);
      job = closePastDays(h.ctx);
      await new Promise((r) => setTimeout(r, 300));
      await sql`UPDATE queue_entries SET status = 'completed', finished_at = '2027-01-03T18:20:00Z'
        WHERE id = ${entry.id}`.execute(trx);
    });
    await job!;
    const after = await h.ctx.db
      .selectFrom('queue_entries')
      .select(['finished_at', 'auto_closed'])
      .where('id', '=', entry.id)
      .executeTakeFirstOrThrow();
    expect(after).toEqual({ finished_at: new Date('2027-01-03T18:20:00Z'), auto_closed: false });
  });

  it('refuses a new timezone while visits are booked under the old one', async () => {
    const { body: settings } = await h.call('GET', '/api/clinic');
    const doctor = await addDoctor(h);
    await fillDays(doctor.id, '2027-01-06', 1);
    const save = (timezone: string) =>
      h.call('PUT', '/api/clinic', { as: admin.cookie, body: { ...settings, timezone } });
    expect((await save('America/New_York')).body.error.code).toBe('has_bookings');
    expect((await save(settings.timezone)).status).toBe(200);
  });

  it('explains hours that daylight saving skips', async () => {
    const doctor = await addDoctor(h);
    await sql`UPDATE clinic_settings SET timezone = 'America/New_York'`.execute(h.ctx.db);
    const res = await h.call('POST', `/api/doctors/${doctor.id}/exceptions`, {
      as: doctor.cookie,
      body: { kind: 'off', date: '2027-03-14', start: '02:00', end: '03:00' },
    });
    await sql`UPDATE clinic_settings SET timezone = 'Asia/Kolkata'`.execute(h.ctx.db);
    expect(res.body.error.code).toBe('no_such_time');
  });

  it('repeats a successful check-in even after the code on the screen has changed', async () => {
    const doctor = await addDoctor(h);
    const patient = await h.user('patient');
    const visit = await h.call('POST', '/api/appointments', {
      as: patient.cookie,
      body: { doctorId: doctor.id, startAt: '2027-01-04T05:15:00Z' },
    });
    const body = { code: checkInCode(h.ctx.config.APP_SECRET, h.now()), appointmentId: visit.body.id };
    const checkIn = (key: string) => h.call('POST', '/api/check-in', { as: patient.cookie, body, key });
    const first = await checkIn('check-in-1');
    h.advance(11);
    expect(await checkIn('check-in-1')).toMatchObject({ status: 200, body: first.body });
    expect((await checkIn('check-in-2')).body.error.code).toBe('code_expired');
  });

  it('deletes notifications after 90 days and no sooner', async () => {
    const { id } = await h.user('patient');
    const add = (key: string, days: number) =>
      sql`INSERT INTO notifications (user_id, kind, title, body, dedupe_key, created_at)
        VALUES (${id}, 'near', '', '', ${key}, ${new Date(h.now().getTime() - days * 86_400_000)})`.execute(h.ctx.db);
    await add('old', 91);
    await add('recent', 89);
    await deleteExpired(h.ctx);
    const kept = await h.ctx.db.selectFrom('notifications').select('dedupe_key').where('user_id', '=', id).execute();
    expect(kept).toEqual([{ dedupe_key: 'recent' }]);
  });
});

it('notices a listening connection that died without closing', async () => {
  const target = new URL(h.ctx.config.DATABASE_URL);
  const sockets: net.Socket[] = [];
  const proxy = net.createServer((client) => {
    const server = net.connect(Number(target.port), target.hostname);
    sockets.push(client, server);
    client.on('data', (b) => server.write(b)).on('error', () => undefined);
    server.on('data', (b) => client.write(b)).on('error', () => undefined);
  });
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
  const through = new URL(target);
  through.host = `127.0.0.1:${(proxy.address() as net.AddressInfo).port}`;
  const seen: string[] = [];
  const bus = startBus(through.toString(), h.ctx.log, ({ event }) => seen.push(event.type), 200);
  await bus.ready;
  // The network stops carrying data, but neither side is told.
  sockets.forEach((s) => s.removeAllListeners('data').resume());
  await expect.poll(() => seen, { timeout: 10_000 }).toContain('resync');
  await bus.stop();
  sockets.forEach((s) => s.destroy());
  proxy.close();
});
