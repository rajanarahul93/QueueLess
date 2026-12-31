import type { ChatReply } from '@queueless/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDoctor, createHarness, type Harness } from '../harness.ts';

const START = '2027-01-04T03:30:00Z'; // Monday 09:00 in the clinic.
let h: Harness;
let iyer: Awaited<ReturnType<typeof addDoctor>>;
let khan: Awaited<ReturnType<typeof addDoctor>>;
let patient: Awaited<ReturnType<Harness['user']>>;
beforeAll(async () => {
  h = await createHarness(START);
  iyer = await addDoctor(h, { name: 'Dr Kavita Iyer' });
  khan = await addDoctor(h, { name: 'Dr Sameer Khan' });
});
beforeEach(async () => {
  h.setNow(START);
  patient = await h.user('patient');
});
afterAll(() => h.close());

const at = (date: string, time: string) => new Date(`${date}T${time}:00+05:30`).toISOString();
function talk(as?: string) {
  let sessionId: string | null = null;
  const send = async (text: string): Promise<ChatReply & { all: string }> => {
    const res = await h.call<ChatReply>('POST', '/api/chat', { as, body: { sessionId, text } });
    expect(res.status).toBe(200);
    sessionId = res.body.sessionId;
    return { ...res.body, all: res.body.messages.join(' ') };
  };
  return { send, id: () => sessionId };
}
const visits = async (patientId = patient.id) =>
  h.ctx.db
    .selectFrom('appointments')
    .select(['id', 'doctor_id', 'start_at', 'status'])
    .where('patient_id', '=', patientId)
    .orderBy('created_at')
    .execute();
const bookDirectly = async (doctorId: string, startAt: string, as = patient.cookie) => {
  const res = await h.call('POST', '/api/appointments', { as, body: { doctorId, startAt } });
  expect(res.status).toBe(201);
  return res.body.id as string;
};

describe('booking', () => {
  it('books from one sentence, but only after a yes', async () => {
    const { send } = talk(patient.cookie);
    const ask = await send('Book Dr Iyer tomorrow at 10:30');
    expect(ask.all).toBe('Book Dr Kavita Iyer on Tue 5 Jan at 10:30 am?');
    expect(await visits()).toHaveLength(0);
    const done = await send('Yes, book it');
    expect(done).toMatchObject({ tone: 'success', changed: true });
    expect(await visits()).toMatchObject([
      { doctor_id: iyer.id, start_at: new Date(at('2027-01-05', '10:30')), status: 'booked' },
    ]);
  });

  it('asks for each missing detail, and every suggested reply is understood', async () => {
    const { send } = talk(patient.cookie);
    expect((await send('book a visit')).all).toContain('Which doctor');
    const days = await send('Dr Sameer Khan');
    expect(days.all).toContain('Which day');
    const times = await send(days.quickReplies[1]!.text);
    expect(times.all).toContain('What time on Tue 5 Jan');
    const confirm = await send(times.quickReplies[2]!.text);
    expect(confirm.all).toContain(times.quickReplies[2]!.text);
    expect((await send(confirm.quickReplies[0]!.text)).changed).toBe(true);
    expect(await visits()).toHaveLength(1);
  });

  it('accepts corrections, questions and refusals along the way', async () => {
    const { send } = talk(patient.cookie);
    await send('book dr iyer on wednesday at 11');
    expect((await send('make it 12:15')).all).toContain('Wed 6 Jan at 12:15 pm');
    expect((await send('yes but on thursday')).all).toContain('Thu 7 Jan');
    expect((await send('is there parking?')).messages).toHaveLength(2);
    expect((await send('change the doctor')).all).toContain('Which doctor');
    expect((await send('hmm')).all).toContain('did not catch');
    expect((await send('no')).all).toContain('nothing was changed');
    expect((await send('yes')).all).toContain('nothing waiting');
    expect(await visits()).toHaveLength(0);
  });

  it('offers near times when the one asked for is taken', async () => {
    const other = await h.user('patient');
    await bookDirectly(khan.id, at('2027-01-06', '15:00'), other.cookie);
    const { send } = talk(patient.cookie);
    const reply = await send('book khan wednesday 3pm');
    expect(reply.all).toContain('3:00 pm is not free');
    expect(reply.quickReplies.map((q) => q.label)).toContain('2:45 pm');
    expect((await send('the first one')).all).toContain(reply.quickReplies[0]!.label);
  });

  it('says so when only one time or one day is free', async () => {
    const doctor = await addDoctor(h, { name: 'Dr Uma Pillai' });
    const { slots } = (await h.call('GET', `/api/doctors/${doctor.id}/slots?from=2027-01-05&days=1`)).body[0];
    const free = slots.filter((s: { available: boolean }) => s.available);
    const others = free.filter(
      (s: { startAt: string }) => s.startAt !== new Date(at('2027-01-05', '10:30')).toISOString(),
    );
    for (const slot of others) await bookDirectly(doctor.id, slot.startAt, (await h.user('patient')).cookie);
    const { send } = talk(patient.cookie);
    const ask = await send('book dr pillai tomorrow');
    expect(ask.all).toContain('There is one free time with Dr Uma Pillai on Tue 5 Jan.');
    expect(ask.quickReplies.filter((r) => /am|pm/.test(r.label))).toHaveLength(1);
    const near = await talk(patient.cookie).send('book dr pillai tomorrow at 11:00');
    expect(near.all).toContain('There is one free time that day:');
    expect((await send(ask.quickReplies[0]!.text)).all).toContain('at 10:30 am?');

    const visiting = await addDoctor(h, { name: 'Dr Neel Bose' });
    await h.ctx.db.deleteFrom('availability_rules').where('doctor_id', '=', visiting.id).execute();
    const hours = (date: string) => ({
      doctor_id: visiting.id,
      kind: 'extra' as const,
      start_at: new Date(at(date, '10:00')),
      end_at: new Date(at(date, '12:00')),
      reason: '',
    });
    await h.ctx.db.insertInto('schedule_exceptions').values(hours('2027-01-06')).execute();
    const oneDay = await talk(patient.cookie).send('book dr bose tomorrow');
    expect(oneDay.all).toBe('Dr Neel Bose has no free times on Tue 5 Jan. Only one day has some:');
    expect(oneDay.quickReplies.map((r) => r.text)).toEqual(['Wed 6 Jan']);
    await h.ctx.db.insertInto('schedule_exceptions').values(hours('2027-01-07')).execute();
    expect((await talk(patient.cookie).send('book dr bose tomorrow')).all).toContain('These days have some:');
  });

  it('explains when the slot goes while the patient decides', async () => {
    const { send } = talk(patient.cookie);
    await send('book dr khan on thursday at 4pm');
    const other = await h.user('patient');
    await bookDirectly(khan.id, at('2027-01-07', '16:00'), other.cookie);
    const reply = await send('yes');
    expect(reply).toMatchObject({ tone: 'error', changed: false });
    expect(reply.all).toContain('just been taken');
    expect(reply.quickReplies.length).toBeGreaterThan(1);
    // The conversation survives the failed change.
    expect((await send(reply.quickReplies[0]!.text)).all).toContain('Book Dr Sameer Khan');
  });

  it('recovers from a database constraint, not only from its own checks', async () => {
    await bookDirectly(iyer.id, at('2027-01-08', '10:00'));
    const { send } = talk(patient.cookie);
    await send('book dr iyer friday 2pm');
    const reply = await send('yes'); // One active visit per doctor per day is a unique index.
    expect(reply).toMatchObject({ tone: 'error', changed: false });
    expect((await send('hello')).tone).toBe('normal');
    expect(await visits()).toHaveLength(1);
  });

  it('books once when "yes" is sent many times at once', async () => {
    const { send, id } = talk(patient.cookie);
    await send('book dr iyer on friday at 9am');
    const sessionId = id();
    const replies = await Promise.all(
      Array.from({ length: 10 }, () =>
        h.call<ChatReply>('POST', '/api/chat', { as: patient.cookie, body: { sessionId, text: 'yes' } }),
      ),
    );
    expect(replies.filter((r) => r.body.changed)).toHaveLength(1);
    expect(await visits()).toHaveLength(1);
  });

  it('finds the earliest time, and refuses days outside the booking window', async () => {
    const { send } = talk(patient.cookie);
    expect((await send('earliest appointment with dr khan')).all).toMatch(/Book Dr Sameer Khan on Mon 4 Jan/);
    await send('stop');
    expect((await send('book dr khan on 20 march')).all).toContain('up to 30 days ahead');
    expect((await send('31 feb')).all).toContain('does not exist');
    expect((await send('yesterday')).all).toContain('already passed');
  });
});

describe('moving and cancelling', () => {
  it('picks the visit by day and moves it to the other day', async () => {
    const monday = await bookDirectly(iyer.id, at('2027-01-11', '10:00'));
    await bookDirectly(khan.id, at('2027-01-12', '10:00'));
    const { send } = talk(patient.cookie);
    const ask = await send('move my appointment from 11 jan to 13 jan at 11am');
    expect(ask.all).toBe('Move your visit with Dr Kavita Iyer from Mon 11 Jan at 10:00 am to Wed 13 Jan at 11:00 am?');
    await send('yes');
    const moved = (await visits()).find((v) => v.id === monday)!;
    expect(moved.start_at).toEqual(new Date(at('2027-01-13', '11:00')));
  });

  it('asks which visit, then cancels only that one', async () => {
    await bookDirectly(iyer.id, at('2027-01-11', '10:00'));
    const second = await bookDirectly(khan.id, at('2027-01-12', '11:30'));
    const { send } = talk(patient.cookie);
    const which = await send('cancel my appointment');
    expect(which.quickReplies).toHaveLength(2);
    expect((await send(which.quickReplies[1]!.text)).all).toContain('Cancel your visit with Dr Sameer Khan');
    expect((await send('Yes, cancel it')).changed).toBe(true);
    expect((await visits()).filter((v) => v.status === 'cancelled').map((v) => v.id)).toEqual([second]);
  });

  it('does nothing for "don’t cancel", and applies the clinic’s cutoff', async () => {
    await bookDirectly(iyer.id, at('2027-01-04', '11:00'));
    const { send } = talk(patient.cookie);
    await send('don’t cancel my appointment');
    await send('yes');
    expect((await visits())[0]!.status).toBe('booked');
    h.setNow('2027-01-04T05:00:00Z'); // 30 minutes before the visit.
    await send('cancel my appointment');
    const reply = await send('yes');
    expect(reply.tone).toBe('error');
    expect(reply.all).toContain('call reception');
    expect((await visits())[0]!.status).toBe('booked');
  });

  it('never sees another patient’s visits', async () => {
    const other = await h.user('patient');
    await bookDirectly(iyer.id, at('2027-01-14', '10:00'), other.cookie);
    const { send } = talk(patient.cookie);
    expect((await send('cancel my appointment with dr iyer')).all).toContain('no upcoming visits');
    expect((await send('my visits')).all).toContain('no upcoming visits');
  });
});

describe('questions', () => {
  it('reports the live wait, and what to do before check-in', async () => {
    const reception = await h.user('receptionist');
    const visit = await bookDirectly(iyer.id, at('2027-01-04', '10:00'));
    const { send } = talk(patient.cookie);
    expect((await send('how long is my wait')).all).toContain('not in the queue yet');
    await h.call('POST', '/api/queue/walk-ins', {
      as: reception.cookie,
      body: { doctorId: iyer.id, patientName: 'Ahead', emergencyReason: 'Severe pain' },
    });
    await h.call('POST', `/api/appointments/${visit}/check-in`, { as: reception.cookie });
    expect((await send('how long is my wait')).all).toMatch(
      /1 person is ahead of you\. The estimated wait is .* minutes/,
    );
  });

  it('answers from current clinic settings', async () => {
    const { send } = talk();
    await h.ctx.db.updateTable('clinic_settings').set({ parking_info: 'Park behind the pharmacy.' }).execute();
    expect((await send('is there parking')).all).toBe('Park behind the pharmacy.');
    expect((await send('fees')).all).toContain('Dr Sameer Khan: ₹500');
    expect((await send('is dr khan available tomorrow')).all).toContain('free on Tue 5 Jan');
    expect((await send('i need a dentist')).all).toContain('do not have a doctor for that');
  });

  it('sends urgent symptoms to emergency services and drops any pending change', async () => {
    const { send } = talk(patient.cookie);
    await send('book dr iyer on friday at 11am');
    const reply = await send('actually I have chest pain');
    expect(reply.tone).toBe('urgent');
    expect(reply.all).toContain('112');
    await send('yes');
    expect(await visits()).toHaveLength(0);
    expect((await send('what tablet should I take for fever')).all).toContain('cannot give medical advice');
  });
});

describe('a message about suicide', () => {
  it('gets its own reply, with emergency help and the mental health line from settings', async () => {
    const { send } = talk(patient.cookie);
    await send('book dr iyer on friday at 11am');
    const reply = await send('I want to kill myself');
    expect(reply.tone).toBe('normal');
    expect(reply.all).toContain('call 112');
    expect(reply.all).toContain('Tele-MANAS on 14416');
    expect(reply.all).not.toContain('assess symptoms');
    await send('yes');
    expect(await visits()).toHaveLength(0);

    await h.ctx.db.updateTable('clinic_settings').set({ mental_health_number: '1800 891 4416' }).execute();
    expect((await send('I want to die')).all).toContain('1800 891 4416');
  });
});

describe('access', () => {
  it('lets guests ask, but not act', async () => {
    const { send } = talk();
    const doctors = await send('which doctors are available');
    expect(doctors.all).toContain('Dr Kavita Iyer');
    expect(doctors.quickReplies.map((r) => r.text)).toEqual(['Opening hours', 'Fees', 'Where are you?']);
    expect((await send('book dr iyer tomorrow at 10')).all).toContain('log in');
    expect((await send('yes')).changed).toBe(false);
  });

  it('refuses staff, and never continues someone else’s conversation', async () => {
    const reception = await h.user('receptionist');
    expect(
      (await h.call('POST', '/api/chat', { as: reception.cookie, body: { sessionId: null, text: 'hi' } })).status,
    ).toBe(403);
    const mine = talk(patient.cookie);
    await mine.send('book dr iyer on friday at 3pm');
    const other = await h.user('patient');
    for (const as of [other.cookie, undefined]) {
      const res = await h.call<ChatReply>('POST', '/api/chat', { as, body: { sessionId: mine.id(), text: 'yes' } });
      expect(res.body.changed).toBe(false);
      expect(res.body.sessionId).not.toBe(mine.id());
    }
    expect(await visits(other.id)).toHaveLength(0);
  });

  it('forgets the conversation after 30 minutes, and never stores what was typed', async () => {
    const { send, id } = talk(patient.cookie);
    await send('book dr iyer on friday at 3:30pm for my secret rash');
    const rows = await h.ctx.db.selectFrom('chat_sessions').selectAll().execute();
    expect(JSON.stringify(rows)).not.toMatch(/secret|rash/);
    const before = id();
    h.advance(31);
    expect((await send('yes')).changed).toBe(false);
    expect(id()).not.toBe(before);
  });

  it('limits how fast messages can be sent', async () => {
    const send = () => h.call('POST', '/api/chat', { as: patient.cookie, body: { sessionId: null, text: 'hi' } });
    const results = [];
    for (let i = 0; i < 9; i++) results.push(...(await Promise.all(Array.from({ length: 10 }, send))));
    expect(results.filter((r) => r.status === 429)).toHaveLength(10);
  });
});
