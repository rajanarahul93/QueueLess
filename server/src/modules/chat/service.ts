import type { Appointment, ChatReply, DaySlots, DoctorCard } from '@queueless/shared';
import { sql } from 'kysely';
import type { Op } from '../../core/context.ts';
import { AppError, fromDatabase } from '../../core/errors.ts';
import { addDays, addMinutes, formatWhen, localDateOf } from '../../core/time.ts';
import { listAppointments } from '../appointments/repo.ts';
import * as appointments from '../appointments/service.ts';
import { listDoctorCards, listSlots, listSlotsFor } from '../doctors/service.ts';
import { minuteToTime, timeToMinute } from '../doctors/slots.ts';
import { trackMine } from '../queue/service.ts';
import { getSettings } from '../settings/service.ts';
import { understand, type Intent, type TimeWish, type Understood } from './language.ts';

const SESSION_MINUTES = 30;
type Flow = 'book' | 'reschedule' | 'cancel';

/** What is known so far. The step is worked out from it, so the two can never disagree. */
export interface State {
  flow: Flow | null;
  doctorId: string | null;
  visitId: string | null;
  date: string | null;
  time: TimeWish | null;
  startAt: string | null;
  /** Texts of the choices last offered, for "the second one". */
  offered: string[];
  misses: number;
}
export const EMPTY: State = {
  flow: null,
  doctorId: null,
  visitId: null,
  date: null,
  time: null,
  startAt: null,
  offered: [],
  misses: 0,
};

export type Step = 'idle' | 'choose_visit' | 'choose_doctor' | 'choose_day' | 'choose_time' | 'confirm';

/** The conversation's state machine: the next thing to ask depends only on what is still missing. */
export function stepOf(state: State): Step {
  if (state.flow === null) return 'idle';
  if (state.flow === 'book' ? !state.doctorId : !state.visitId)
    return state.flow === 'book' ? 'choose_doctor' : 'choose_visit';
  if (state.flow === 'cancel') return 'confirm';
  if (!state.date) return 'choose_day';
  return state.startAt ? 'confirm' : 'choose_time';
}

type Settings = Awaited<ReturnType<typeof getSettings>>;
interface Turn {
  op: Op;
  settings: Settings;
  doctors: DoctorCard[];
  today: string;
  state: State;
}
type Reply = Omit<ChatReply, 'sessionId'>;
type Choice = string | { label: string; text: string };

const say = (messages: string | string[], choices: Choice[] = [], extra: Partial<Reply> = {}): Reply => ({
  messages: [messages].flat(),
  quickReplies: choices.map((c) => (typeof c === 'string' ? { label: c, text: c } : c)),
  tone: 'normal',
  changed: false,
  ...extra,
});

const PATIENT_MENU = ['Book a visit', 'My visits', 'How long is my wait?', 'Opening hours'];
const GUEST_MENU = ['Which doctors are available?', 'Opening hours', 'Fees', 'Where are you?'];
const menu = (t: Turn) => (t.op.actor.role === 'patient' ? PATIENT_MENU : GUEST_MENU);
const reset = (t: Turn) => (t.state = { ...EMPTY });

const when = (t: Turn, iso: string) => formatWhen(new Date(iso), t.settings.timezone);
const dayLabel = (t: Turn, iso: string) => when(t, iso).split(' at ')[0]!;
const timeLabel = (t: Turn, iso: string) => when(t, iso).split(' at ')[1]!;
const minuteOf = (t: Turn, iso: string) =>
  timeToMinute(
    new Intl.DateTimeFormat('en-GB', { timeZone: t.settings.timezone, hour: '2-digit', minute: '2-digit' }).format(
      new Date(iso),
    ),
  );
const clockLabel = (minute: number) => {
  const [h = 0, m = 0] = minuteToTime(minute).split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};
const visitLabel = (t: Turn, a: Appointment) => `${a.doctorName}, ${when(t, a.startAt)}`;
const doctorName = (t: Turn, id: string | null) => t.doctors.find((d) => d.id === id)?.fullName ?? 'the doctor';

/** A few choices spread over the day, always including the first. */
const spread = <T>(items: T[], count: number): T[] =>
  items.length <= count
    ? items
    : Array.from({ length: count }, (_, i) => items[Math.floor((i * items.length) / count)]!);

async function freeSlots(t: Turn, doctorId: string, from: string, days: number) {
  return onlyFree(await listSlots(t.op, doctorId, from, days));
}

const onlyFree = (list: DaySlots[]) =>
  list
    .map((d) => ({ date: d.date, slots: d.slots.filter((s) => s.available).map((s) => s.startAt) }))
    .filter((d) => d.slots.length > 0);

async function upcomingVisits(t: Turn): Promise<Appointment[]> {
  const list = await listAppointments(t.op.db, { patientId: t.op.actor.id!, bookedOnly: true });
  return list.filter((a) => new Date(a.startAt) > t.op.now).sort((a, b) => a.startAt.localeCompare(b.startAt));
}

/** Runs one message through the conversation. `t.state` is the updated state afterwards. */
async function respond(t: Turn, text: string): Promise<Reply> {
  const read = (s: string) =>
    understand(s, { today: t.today, doctors: t.doctors, expectsTime: stepOf(t.state) === 'choose_time' });
  let u = read(text);
  const { settings, op } = t;

  if (u.urgent) {
    reset(t); // Nothing should be left waiting for a "yes".
    if (u.crisis) {
      return say(
        [
          `I’m sorry things are this hard. You don’t have to face this alone. If anyone is in danger or hurt right now, call ${settings.emergencyNumber}, or tell clinic staff if you are here.`,
          `You can also talk to someone now, day or night, by calling Tele-MANAS on ${settings.mentalHealthNumber}. It is free.`,
        ],
        [],
        // Not the red alarm style, which would feel harsh here.
      );
    }
    return say(
      [
        `This may be an emergency. Call ${settings.emergencyNumber} now, or tell clinic staff straight away if you are at the clinic.`,
        `I cannot assess symptoms. Reception is on ${settings.phone}.`,
      ],
      [],
      { tone: 'urgent' },
    );
  }

  const step = stepOf(t.state);
  if (step !== 'idle') {
    const offered = u.choice === null ? undefined : t.state.offered.at(u.choice);
    if (offered) u = read(offered);
    if (u.stop) {
      reset(t);
      return say('Okay, I stopped there. Nothing was changed.', menu(t));
    }
    if (step === 'confirm') {
      if (u.answer === 'yes') return perform(t);
      if (u.answer === 'no' && !hasDetails(u)) {
        reset(t);
        return say('Okay, nothing was changed.', menu(t));
      }
    } else if (u.answer === 'no' && !hasDetails(u)) {
      reset(t);
      return say('Okay, nothing was changed.', menu(t));
    }
  } else if (u.negated && u.intents.length === 0) {
    return say('Okay, nothing was changed.', menu(t));
  } else if (u.answer !== null && u.intents.length === 0) {
    return say('There is nothing waiting for an answer. What would you like to do?', menu(t));
  }

  const [best, second] = u.intents;
  const action = isAction(best?.intent) ? best.intent : null;
  if (t.state.flow) {
    // In the middle of booking, "change the time" is about this booking, not an existing visit.
    const switching =
      action && action !== t.state.flow && (t.state.flow === 'cancel' || u.mentionsVisit || action === 'cancel');
    if (!switching) return continueFlow(t, u, best?.intent);
    reset(t);
  }

  if (action) {
    if (op.actor.role !== 'patient') {
      return say(
        [
          'Please log in first, so I know whose visit it is. Then I can book, move or cancel for you.',
          'I can still tell you who is available.',
        ],
        ['Which doctors are available?', 'Fees'],
      );
    }
    // Two different changes with similar evidence: ask, never guess.
    if (second && isAction(second.intent) && best!.score - second.score < 1) {
      return say('Would you like to do one of these?', [LABELS[action], LABELS[second.intent]]);
    }
    t.state = { ...EMPTY, flow: action };
    return continueFlow(t, u, undefined);
  }
  if (best) return answer(t, best.intent, u);
  if (u.doctorIds.length > 0 || u.specialty) return answer(t, 'doctors', u);

  t.state = { ...t.state, misses: t.state.misses + 1 };
  return say(
    t.state.misses > 1
      ? `Sorry, I still did not understand. You can choose one of these, or call reception on ${settings.phone}.`
      : 'Sorry, I did not understand that. Is it one of these?',
    menu(t),
  );
}

const LABELS: Record<Flow, string> = { book: 'Book a visit', reschedule: 'Move a visit', cancel: 'Cancel a visit' };
const isAction = (intent: Intent | undefined): intent is Flow =>
  intent === 'book' || intent === 'reschedule' || intent === 'cancel';
const hasDetails = (u: Understood) =>
  u.dates.length > 0 || u.time !== null || u.doctorIds.length > 0 || u.specialty !== null || u.earliest || u.anyDoctor;

async function continueFlow(t: Turn, u: Understood, intent: Intent | undefined): Promise<Reply> {
  const starting = intent === undefined && t.state.offered.length === 0 && t.state.misses === 0;
  if (!starting && !hasDetails(u)) {
    if (u.tokens.includes('change')) {
      const { flow, visitId, doctorId, date } = t.state;
      const keepDoctor = flow === 'reschedule' || !u.tokens.includes('doctor');
      const keepDay = keepDoctor && !u.tokens.includes('day') && !u.tokens.includes('date');
      t.state = { ...EMPTY, flow, visitId, doctorId: keepDoctor ? doctorId : null, date: keepDay ? date : null };
      return ask(t);
    }
    // A question in the middle of a booking gets its answer, then the booking carries on.
    if (intent && !isAction(intent)) {
      const reply = await answer(t, intent, u);
      const question = await ask(t);
      return { ...question, messages: [...reply.messages, ...question.messages] };
    }
    t.state = { ...t.state, misses: t.state.misses + 1 };
    const question = await ask(t);
    const hint =
      t.state.misses > 1
        ? `Sorry, I did not catch that. You can also call reception on ${t.settings.phone}.`
        : 'Sorry, I did not catch that.';
    return { ...question, messages: [hint, ...question.messages] };
  }
  t.state = { ...t.state, misses: 0 };
  const problem = await fill(t, u);
  if (problem) return problem;
  return ask(t);
}

/** Copies details from the message into the state. Returns a reply when a detail cannot be used. */
async function fill(t: Turn, u: Understood): Promise<Reply | null> {
  let dates = u.dates;
  if (t.state.flow !== 'book' && !t.state.visitId) {
    const visits = await upcomingVisits(t);
    if (visits.length === 0) {
      reset(t);
      return say('You have no upcoming visits.', ['Book a visit']);
    }
    let matching = u.doctorIds.length > 0 ? visits.filter((a) => u.doctorIds.includes(a.doctorId)) : visits;
    if (matching.length === 0) {
      const question = await ask(t);
      return {
        ...question,
        messages: [`You have no upcoming visit with ${doctorName(t, u.doctorIds[0]!)}.`, ...question.messages],
      };
    }
    // "Move my Monday visit to Friday": the first date picks the visit, the second is where it goes.
    const [first] = dates;
    if (first && !first.afterTo && (t.state.flow === 'cancel' || dates.length > 1 || matching.length > 1)) {
      const onDay = matching.filter((a) => a.serviceDate === first.date);
      if (onDay.length > 0) {
        matching = onDay;
        dates = dates.slice(1);
      } else if (t.state.flow === 'cancel') {
        const question = await ask(t);
        return { ...question, messages: ['You have no visit on that day.', ...question.messages] };
      }
    }
    if (matching.length === 1) t.state = { ...t.state, visitId: matching[0]!.id, doctorId: matching[0]!.doctorId };
    if (t.state.flow === 'cancel') return null;
  } else if (t.state.flow === 'book') {
    if (u.specialty && u.doctorIds.length === 0) {
      const question = await ask({ ...t, state: { ...t.state, doctorId: null } });
      t.state = { ...t.state, doctorId: null, startAt: null };
      return { ...question, messages: ['We do not have a doctor for that at this clinic.', ...question.messages] };
    }
    let chosen = u.doctorIds;
    if (chosen.length === 0 && u.anyDoctor && !t.state.doctorId) {
      chosen = t.doctors
        .filter((d) => d.nextSlot)
        .sort((a, b) => a.nextSlot!.localeCompare(b.nextSlot!))
        .slice(0, 1)
        .map((d) => d.id);
    }
    if (chosen.length > 1) {
      remember(t, { dates, u });
      const names = t.doctors.filter((d) => chosen.includes(d.id)).map((d) => d.fullName);
      return offer(t, 'Which doctor would you like?', names);
    }
    if (chosen[0] && chosen[0] !== t.state.doctorId) t.state = { ...t.state, doctorId: chosen[0], startAt: null };
  }
  return remember(t, { dates, u });
}

function remember(t: Turn, { dates, u }: { dates: Understood['dates']; u: Understood }): Reply | null {
  const last = dates.at(-1);
  if (u.time) t.state = { ...t.state, time: u.time, startAt: null };
  if (u.earliest)
    t.state = { ...t.state, date: t.state.date ?? t.today, time: u.time ?? { from: 0, to: 1440 }, startAt: null };
  if (!last) return null;
  const limit = addDays(t.today, t.settings.maxDaysAhead);
  if (last.date === null) return say('That date does not exist. Which day would you like?');
  if (last.date < t.today) return say('That day has already passed. Which day would you like?');
  if (last.date > limit) {
    return say(
      `Visits can be booked up to ${t.settings.maxDaysAhead} days ahead, until ${dayLabel(t, `${limit}T06:00:00Z`)}. Which day would you like?`,
    );
  }
  t.state = { ...t.state, date: last.date, startAt: null };
  return null;
}

function offer(t: Turn, message: string | string[], choices: string[]): Reply {
  t.state = { ...t.state, offered: choices };
  return say(message, choices);
}

/** Asks for whatever is still missing, or asks for a clear yes once everything is known. */
async function ask(t: Turn): Promise<Reply> {
  const { state } = t;
  switch (stepOf(state)) {
    case 'idle':
      return say('What would you like to do?', menu(t));
    case 'choose_visit': {
      const visits = await upcomingVisits(t);
      return offer(
        t,
        state.flow === 'cancel' ? 'Which visit would you like to cancel?' : 'Which visit would you like to move?',
        visits.map((a) => visitLabel(t, a)),
      );
    }
    case 'choose_doctor':
      return offer(
        t,
        'Which doctor would you like to see?',
        t.doctors.map((d) => d.fullName),
      );
    case 'choose_day':
      return askDay(t, `Which day would you like to see ${doctorName(t, state.doctorId)}?`);
    case 'choose_time':
      return askTime(t);
    case 'confirm':
      return askConfirm(t);
  }
}

/** `single` replaces the message when only one day has free times. */
async function askDay(t: Turn, message: string, single = message): Promise<Reply> {
  const days = await freeSlots(t, t.state.doctorId!, t.today, t.settings.maxDaysAhead + 1);
  if (days.length === 0) {
    const name = doctorName(t, t.state.doctorId);
    reset(t);
    return say(
      `${name} has no free times in the next ${t.settings.maxDaysAhead} days. Please call reception on ${t.settings.phone}.`,
      ['Book a visit'],
    );
  }
  return offer(
    t,
    days.length === 1 ? single : message,
    days.slice(0, 4).map((d) => dayLabel(t, d.slots[0]!)),
  );
}

async function askTime(t: Turn): Promise<Reply> {
  const { doctorId, date, time } = t.state;
  const name = doctorName(t, doctorId);
  // "Earliest" searches forward from the chosen day. Otherwise only that day counts.
  const anyTime = time !== null && 'from' in time && time.from === 0 && time.to === 1440;
  const [day] = await freeSlots(t, doctorId!, date!, anyTime ? t.settings.maxDaysAhead + 1 : 1);
  if (!day) {
    const label = dayLabel(t, `${date}T06:00:00Z`);
    t.state = { ...t.state, date: null };
    const none = `${name} has no free times on ${label}.`;
    return askDay(t, `${none} These days have some:`, `${none} Only one day has some:`);
  }
  if (anyTime) {
    t.state = { ...t.state, date: day.date, startAt: day.slots[0]! };
    return askConfirm(t);
  }
  const label = dayLabel(t, day.slots[0]!);
  const those = (many: string) => (day.slots.length === 1 ? 'There is one free time that day:' : many);
  const labels = (slots: string[]) => slots.map((s) => timeLabel(t, s));
  if (time && 'exact' in time) {
    const match = day.slots.find((s) => minuteOf(t, s) === time.exact);
    if (match) {
      t.state = { ...t.state, startAt: match };
      return askConfirm(t);
    }
    const nearest = [...day.slots]
      .sort((a, b) => Math.abs(minuteOf(t, a) - time.exact) - Math.abs(minuteOf(t, b) - time.exact))
      .slice(0, 4)
      .sort();
    t.state = { ...t.state, time: null };
    return offer(
      t,
      `${clockLabel(time.exact)} is not free with ${name} on ${label}. ${those('These are the closest times:')}`,
      labels(nearest),
    );
  }
  const inRange = time ? day.slots.filter((s) => minuteOf(t, s) >= time.from && minuteOf(t, s) < time.to) : day.slots;
  t.state = { ...t.state, time: null };
  if (inRange.length === 0) {
    return offer(
      t,
      `${name} has nothing free then on ${label}. ${those('These times are free:')}`,
      labels(spread(day.slots, 5)),
    );
  }
  return offer(
    t,
    inRange.length === 1
      ? `There is one free time with ${name}${day.slots.length > 1 ? ' then' : ''} on ${label}. Choose it, or type another day or time.`
      : `What time on ${label}? Here are some free times with ${name}. You can also type another.`,
    labels(spread(inRange, 5)),
  );
}

async function askConfirm(t: Turn): Promise<Reply> {
  const { flow, startAt, doctorId, visitId } = t.state;
  const name = doctorName(t, doctorId);
  if (flow === 'book') {
    return offer(t, `Book ${name} on ${when(t, startAt!)}?`, ['Yes, book it', 'No']);
  }
  const visit = (await upcomingVisits(t)).find((a) => a.id === visitId);
  if (!visit) {
    reset(t);
    return say('That visit has just changed and can no longer be updated here.', ['My visits']);
  }
  return flow === 'cancel'
    ? offer(t, `Cancel your visit with ${visit.doctorName} on ${when(t, visit.startAt)}?`, ['Yes, cancel it', 'No'])
    : offer(t, `Move your visit with ${visit.doctorName} from ${when(t, visit.startAt)} to ${when(t, startAt!)}?`, [
        'Yes, move it',
        'No',
      ]);
}

/** Makes the change through the same services as the website, so every rule and permission check applies. */
async function perform(t: Turn): Promise<Reply> {
  const { op, state } = t;
  // A failed change is undone on its own, so the conversation itself can still be saved.
  await sql`SAVEPOINT chat_change`.execute(op.db);
  try {
    if (state.flow === 'cancel') {
      const visit = await appointments.cancel(op, state.visitId!);
      reset(t);
      return say(
        `Done. Your visit with ${visit.doctorName} on ${when(t, visit.startAt)} is cancelled.`,
        ['Book a visit', 'My visits'],
        { tone: 'success', changed: true },
      );
    }
    const visit =
      state.flow === 'book'
        ? await appointments.book(op, { doctorId: state.doctorId!, startAt: state.startAt!, reason: '' }, op.actor.id!)
        : await appointments.reschedule(op, state.visitId!, state.startAt!);
    reset(t);
    return say(
      [
        `${state.flow === 'book' ? 'Booked' : 'Moved'}. You will see ${visit.doctorName} in ${visit.room} on ${when(t, visit.startAt)}.`,
        t.settings.whatToBring,
      ],
      ['My visits', 'Where are you?'],
      { tone: 'success', changed: true },
    );
  } catch (error) {
    const known = error instanceof AppError ? error : fromDatabase(error);
    if (!known) throw error;
    await sql`ROLLBACK TO SAVEPOINT chat_change`.execute(op.db);
    if (state.flow !== 'cancel' && (known.code === 'slot_taken' || known.code === 'slot_unavailable')) {
      t.state = { ...state, startAt: null, time: null };
      const question = await ask(t);
      return { ...question, messages: ['That time has just been taken.', ...question.messages], tone: 'error' };
    }
    reset(t);
    return say(known.message, menu(t), { tone: 'error' });
  }
}

/** Questions that change nothing. Answers come from clinic settings and live data, never from fixed text. */
async function answer(t: Turn, intent: Intent, u: Understood): Promise<Reply> {
  const { settings: s, op } = t;
  const loggedIn = op.actor.role === 'patient';
  switch (intent) {
    case 'wait': {
      if (!loggedIn)
        return say(
          'Log in to see your place in the queue. If you walked in, open the tracking link from reception.',
          GUEST_MENU,
        );
      const active = (await trackMine(op)).filter((e) => ['waiting', 'called', 'in_consultation'].includes(e.status));
      if (active.length > 0) {
        return say(
          active.map((e) => {
            if (e.status === 'called') return `It is your turn, ${e.token}. Please go to ${e.room}.`;
            if (e.status === 'in_consultation') return `You are with ${e.doctorName} now.`;
            const ahead =
              e.patientsAhead === 0
                ? 'You are next'
                : `${e.patientsAhead} ${e.patientsAhead === 1 ? 'person is' : 'people are'} ahead of you`;
            const range = e.estimate
              ? ` The estimated wait is ${e.estimate.minMinutes === 0 ? `under ${e.estimate.maxMinutes}` : `${e.estimate.minMinutes} to ${e.estimate.maxMinutes}`} minutes.`
              : '';
            return `Token ${e.token} for ${e.doctorName}: ${ahead}.${range}`;
          }),
        );
      }
      const [next] = await upcomingVisits(t);
      if (next?.serviceDate === t.today) {
        return say(
          `You are not in the queue yet. Your visit with ${next.doctorName} is at ${timeLabel(t, next.startAt)}. Check in when you arrive to get your place.`,
          ['How do I check in?'],
        );
      }
      return say('You are not in a queue today.', ['My visits', 'Book a visit']);
    }
    case 'visits': {
      if (!loggedIn) return say('Please log in to see your visits.', GUEST_MENU);
      const visits = await upcomingVisits(t);
      if (visits.length === 0) return say('You have no upcoming visits.', ['Book a visit']);
      return say(
        [
          'Your upcoming visits:',
          ...visits.map(
            (a) =>
              `${visitLabel(t, a)}, ${a.room}${a.needsReschedule ? '. The doctor’s hours changed, so please move it' : ''}.`,
          ),
        ],
        ['Move a visit', 'Cancel a visit'],
      );
    }
    case 'doctors':
      return answerDoctors(t, u);
    case 'fees': {
      const named = t.doctors.filter((d) => u.doctorIds.length === 0 || u.doctorIds.includes(d.id));
      return say(['Consultation fees:', ...named.map((d) => `${d.fullName}: ₹${d.feeInr}`), s.paymentInfo]);
    }
    case 'hours':
      return say(`${s.name} is open ${s.openingHours}`, ['Which doctors are available?']);
    case 'location':
      return say(`We are at ${s.address}.`, ['Is there parking?', 'Opening hours']);
    case 'parking':
      return say(s.parkingInfo || `Please ask reception on ${s.phone} about parking.`, ['Where are you?']);
    case 'payment':
      return say(s.paymentInfo || `Please ask reception on ${s.phone} about payment.`, ['Fees']);
    case 'bring':
      return say(s.whatToBring || `Please ask reception on ${s.phone} what to bring.`);
    case 'checkin':
      return say(
        `Check-in opens ${s.checkinOpensMinutes} minutes before your visit. Scan the code on the waiting-room screen with your phone, or ask reception.`,
        ['How long is my wait?', 'What if I am late?'],
      );
    case 'late':
      return say(
        `If you check in within ${s.graceMinutes} minutes of your time, you keep your place. After that you join the queue from when you arrive.`,
        loggedIn ? ['Move a visit'] : [],
      );
    case 'contact':
      return say(`You can reach reception on ${s.phone}. In an emergency call ${s.emergencyNumber}.`);
    case 'medical':
      return say(
        `I cannot give medical advice, but a doctor can help. If you feel seriously unwell, call ${s.emergencyNumber} or tell clinic staff.`,
        loggedIn ? ['Book a visit', 'Which doctors are available?'] : ['Which doctors are available?'],
      );
    case 'thanks':
      return say('You’re welcome.', menu(t));
    default:
      return say(
        loggedIn
          ? 'Hello. I can book, move or cancel a visit, check your wait, and answer questions about the clinic.'
          : 'Hello. I can tell you which doctors are available and answer questions about the clinic. Log in and I can also book for you.',
        menu(t),
      );
  }
}

async function answerDoctors(t: Turn, u: Understood): Promise<Reply> {
  if (u.specialty && u.doctorIds.length === 0) {
    return say([
      'We do not have a doctor for that at this clinic. Our doctors are:',
      ...t.doctors.map((d) => `${d.fullName}, ${d.specialty}`),
    ]);
  }
  const chosen = t.doctors.filter((d) => u.doctorIds.length === 0 || u.doctorIds.includes(d.id));
  const date = u.dates[0]?.date ?? null;
  const usable = date !== null && date >= t.today && date <= addDays(t.today, t.settings.maxDaysAhead) ? date : null;
  const bookable = t.op.actor.role === 'patient';
  const slots = usable ? await listSlotsFor(t.op, chosen, usable, 1) : null;
  const lines = chosen.map((d) => {
    if (!slots)
      return `${d.fullName}, ${d.specialty}: ${d.nextSlot ? `next free ${when(t, d.nextSlot)}` : 'no free times at the moment'}`;
    const [day] = onlyFree(slots.get(d.id)!);
    const label = dayLabel(t, `${usable}T06:00:00Z`);
    if (!day) return `${d.fullName}, ${d.specialty}: nothing free on ${label}`;
    return `${d.fullName}, ${d.specialty}: free on ${label} at ${spread(day.slots, 4)
      .map((x) => timeLabel(t, x))
      .join(', ')}`;
  });
  return say(
    lines,
    bookable
      ? chosen
          .filter((d) => d.nextSlot)
          .slice(0, 4)
          .map((d) => ({ label: `Book ${d.fullName}`, text: `Book ${d.fullName}` }))
      : GUEST_MENU.slice(1),
  );
}

export async function chat(op: Op, input: { sessionId: string | null; text: string }): Promise<ChatReply> {
  const expiresAt = addMinutes(op.now, SESSION_MINUTES);
  // The row lock makes a doubled "yes" wait for the first one, which clears the question.
  const saved = input.sessionId
    ? await op.db
        .selectFrom('chat_sessions')
        .select(['id', 'state'])
        .where('id', '=', input.sessionId)
        .where('expires_at', '>', op.now)
        .where('user_id', op.actor.id === null ? 'is' : '=', op.actor.id)
        .forUpdate()
        .executeTakeFirst()
    : undefined;
  const settings = await getSettings(op.db);
  const t: Turn = {
    op,
    settings,
    doctors: await listDoctorCards(op),
    today: localDateOf(op.now, settings.timezone),
    state: saved ? (saved.state as State) : { ...EMPTY },
  };
  const reply = await respond(t, input.text);
  const values = { user_id: op.actor.id, state: JSON.stringify(t.state), expires_at: expiresAt };
  const { id } = saved
    ? await op.db
        .updateTable('chat_sessions')
        .set(values)
        .where('id', '=', saved.id)
        .returning('id')
        .executeTakeFirstOrThrow()
    : await op.db.insertInto('chat_sessions').values(values).returning('id').executeTakeFirstOrThrow();
  return { sessionId: id, ...reply };
}
