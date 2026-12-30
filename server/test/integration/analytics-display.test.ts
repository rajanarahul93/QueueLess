import type { Analytics, DisplayBoard } from '@queueless/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDoctor, createHarness, type Harness } from '../harness.ts';

const START = '2027-01-04T04:30:00Z'; // Monday 10:00 in the clinic.
let h: Harness;
let admin: Awaited<ReturnType<Harness['user']>>;
let reception: Awaited<ReturnType<Harness['user']>>;
beforeAll(async () => void (h = await createHarness(START)));
beforeEach(async () => {
  h.setNow(START);
  admin = await h.user('admin');
  reception = await h.user('receptionist');
});
afterAll(() => h.close());
const post = (as: string, url: string, body: object = {}) => h.call('POST', url, { as, body });

describe('analytics', () => {
  it('matches figures worked out by hand', async () => {
    const doctor = await addDoctor(h, { name: 'Dr Figures' });
    const walkIn = (name: string) =>
      post(reception.cookie, '/api/queue/walk-ins', { doctorId: doctor.id, patientName: name });
    const seeNext = async (minutes: number) => {
      const { body } = await post(doctor.cookie, '/api/queue/call-next');
      await post(doctor.cookie, `/api/queue/${body.id}/start`);
      h.advance(minutes);
      await post(doctor.cookie, `/api/queue/${body.id}/finish`);
    };
    // Three arrive at 10:00. Consultations of 10, 20 and 30 minutes give waits of 0, 10 and 30.
    for (const name of ['Ann', 'Ben', 'Cal']) expect((await walkIn(name)).status).toBe(201);
    await seeNext(10);
    await seeNext(20);
    await seeNext(30);
    // One booked visit at 11:15 is missed. A cancelled one must not count either way.
    const [absent, cancels] = [await h.user('patient'), await h.user('patient')];
    const book = (id: string, time: string) =>
      post(reception.cookie, '/api/appointments/for-patient', {
        doctorId: doctor.id,
        patientId: id,
        startAt: new Date(`2027-01-04T${time}:00+05:30`).toISOString(),
      });
    const missed = await book(absent.id, '11:15');
    const cancelled = await book(cancels.id, '12:00');
    await post(reception.cookie, `/api/appointments/${cancelled.body.id}/cancel`);
    h.advance(30);
    expect((await post(reception.cookie, `/api/appointments/${missed.body.id}/no-show`)).status).toBe(200);

    const { body } = await h.call<Analytics>('GET', '/api/analytics?days=7', { as: admin.cookie });
    expect(body).toMatchObject({
      from: '2026-12-29',
      to: '2027-01-04',
      seen: 3,
      walkIns: 3,
      noShows: 1,
      bookedTotal: 1,
      noShowRate: 1,
    });
    expect(body.averageWaitMinutes).toBeCloseTo(40 / 3);
    expect(body.medianWaitMinutes).toBeCloseTo(10);
    expect(body.averageConsultMinutes).toBeCloseTo(20);
    expect(body.daily).toEqual([{ date: '2027-01-04', seen: 3, averageWaitMinutes: expect.closeTo(40 / 3) }]);
    expect(body.peak).toEqual([{ weekday: 1, hour: 10, arrivals: 3 }]);
    expect(body.doctors.find((d) => d.doctorId === doctor.id)).toMatchObject({ seen: 3, noShowRate: 1 });
  });

  it('says there is no data instead of showing zero', async () => {
    h.setNow('2027-06-01T04:30:00Z');
    const later = await h.user('admin');
    const { body } = await h.call<Analytics>('GET', '/api/analytics?days=7', { as: later.cookie });
    expect(body).toMatchObject({ seen: 0, averageWaitMinutes: null, noShowRate: null, daily: [], peak: [] });
  });

  it('is for admins only', async () => {
    const patient = await h.user('patient');
    const doctor = await h.user('doctor');
    for (const as of [patient.cookie, doctor.cookie, reception.cookie])
      expect((await h.call('GET', '/api/analytics', { as })).status).toBe(403);
    expect((await h.call('GET', '/api/analytics')).status).toBe(401);
    expect((await h.call('GET', '/api/analytics?days=9999', { as: admin.cookie })).status).toBe(400);
  });
});

describe('waiting-room display', () => {
  it('shows tokens and never a name or reason', async () => {
    const doctor = await addDoctor(h, { name: 'Dr Board' });
    for (const name of ['Secret Person', 'Hidden Human']) {
      await post(reception.cookie, '/api/queue/walk-ins', {
        doctorId: doctor.id,
        patientName: name,
        reason: 'Private matter',
        phone: '+91 98450 77777',
      });
    }
    await post(doctor.cookie, '/api/queue/call-next');
    const { body } = await h.call<DisplayBoard>('GET', '/api/display');
    const mine = body.doctors.find((d) => d.doctorId === doctor.id)!;
    const p = doctor.tokenPrefix;
    expect(mine).toMatchObject({
      current: { token: `${p}-001`, status: 'called' },
      next: [`${p}-002`],
      waitingCount: 1,
    });
    expect(JSON.stringify(body)).not.toMatch(/Secret|Hidden|Private|77777/);
  });

  it('gives the check-in code only to the clinic’s screen, until the link is replaced', async () => {
    const link = await h.call('GET', '/api/display/link', { as: admin.cookie });
    const key = link.body.url.split('#')[1];
    const board = (k?: string) =>
      h.call<DisplayBoard>('GET', '/api/display', { headers: k === undefined ? {} : { 'x-display-key': k } });
    expect((await board()).body.checkInUrl).toBeNull();
    expect((await board('wrong')).body.checkInQr).toBeNull();
    expect((await board(key)).body.checkInUrl).toContain('/check-in#');
    expect((await h.call('GET', '/api/display/link', { as: reception.cookie })).status).toBe(403);
    expect((await post(reception.cookie, '/api/display/link')).status).toBe(403);

    const next = await post(admin.cookie, '/api/display/link');
    expect((await board(key)).body.checkInUrl).toBeNull();
    expect((await board(next.body.url.split('#')[1])).body.checkInUrl).not.toBeNull();
  });
});
