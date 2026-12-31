import type { Tracking } from '@queueless/shared';
import type { ReactNode } from 'react';
import { time, waitRange } from '../lib/format.ts';
import { useSlide } from '../lib/hooks.ts';
import { routeOf } from '../lib/route.ts';
import { useTimezone } from '../lib/session.ts';
import { STOP, useBoard } from './line.tsx';

const NEAR = 3;
/** More people than this are counted in one stop, so the patient's own card stays on the screen. */
const STOPS_SHOWN = 6;

function describe(t: Tracking): { heading: string; next: string; detail: string } {
  switch (t.status) {
    case 'in_consultation':
      return { heading: 'You’re with the doctor', next: `${t.doctorName}, ${t.room}`, detail: '' };
    case 'completed':
      return {
        heading: 'Visit complete',
        next: 'Thank you for coming',
        detail: 'Please stop at reception on your way out.',
      };
    case 'no_show':
      return {
        heading: 'You missed your turn',
        next: 'Please speak to reception',
        detail: 'They can put you back in the queue.',
      };
    case 'left':
      return {
        heading: 'You left the queue',
        next: 'If that is a mistake, please speak to reception',
        detail: '',
      };
    default: {
      const ahead = t.patientsAhead ?? 0;
      if (ahead === 0)
        return { heading: 'You’re next', next: `Wait near ${t.room}`, detail: 'We will tell you here when to go in.' };
      return {
        heading: ahead === 1 ? '1 person ahead of you' : `${ahead} people ahead of you`,
        ...(ahead <= NEAR
          ? { next: 'Stay in the waiting room', detail: 'Your turn is near. Keep this page open.' }
          : { next: 'You have time', detail: `We will tell you here when ${NEAR} people are left.` }),
      };
    }
  }
}

/** The patient's live place in the queue: a line from the doctor's door down to them. */
export function TicketCard({ tracking: t }: { tracking: Tracking }) {
  const tz = useTimezone();
  if (t.status === 'called') return <YourTurn tracking={t} />;
  const look = describe(t);
  const waiting = t.status === 'waiting';
  return (
    <Band tracking={t} tone="bg-route-soft">
      <div className="grid gap-x-16 gap-y-5 lg:grid-cols-2 lg:items-center">
        <div>
          <div aria-live="polite" aria-atomic="true">
            <h2 className="text-[clamp(2.5rem,11vw,3.25rem)] leading-none lg:text-6xl">{look.heading}</h2>
          </div>
          {waiting && (
            <dl className="mt-4">
              <dt className="text-muted">Estimated wait</dt>
              <dd className="text-2xl font-extrabold">{t.estimate ? waitRange(t.estimate) : 'Not available'}</dd>
              {t.estimate && <dd className="text-lg">Around {time(t.estimate.startAt, tz)}</dd>}
            </dl>
          )}
          <p className="mt-5 text-lg max-lg:hidden">
            <NextStep {...look} />
          </p>
        </div>
        {waiting ? <Line tracking={t} /> : <You tracking={t} />}
        <p className="text-lg lg:hidden">
          <NextStep {...look} />
        </p>
      </div>
    </Band>
  );
}

const NextStep = ({ next, detail }: { next: string; detail: string }) => (
  <>
    <span className="block font-extrabold">{next}</span>
    {detail}
  </>
);

const Band = ({ tracking: t, tone, children }: { tracking: Tracking; tone: string; children: ReactNode }) => (
  <article aria-label={`Token ${t.token}`} data-route={routeOf(t.token)} className={`bleed py-6 lg:py-14 ${tone}`}>
    {children}
  </article>
);

/** Fills the screen below the header, in the colour the patient has been following. */
const YourTurn = ({ tracking: t }: { tracking: Tracking }) => (
  <Band
    tracking={t}
    tone="on-colour animate-arrive bg-route text-white grid min-h-[calc(100dvh-8rem)] content-center lg:min-h-[calc(100dvh-4.25rem)]"
  >
    <div role="status">
      <p className="text-xl">
        <span className="token text-3xl">{t.token}</span>
        <br />
        <span className="text-3xl font-bold">It’s your turn.</span>{' '}
      </p>
      <h2 className="my-4 text-[clamp(4rem,19vw,7rem)] leading-[0.92]">Go to {t.room}.</h2>
      <p className="text-2xl font-bold">{t.doctorName} is ready for you.</p>
    </div>
  </Band>
);

const You = ({ tracking: t }: { tracking: Tracking }) => (
  <div data-key="you" className="relative z-1 flex items-center gap-4 rounded-panel bg-surface p-4 ring-3 ring-route">
    <span className="grid size-12 shrink-0 place-items-center rounded-full bg-route text-sm font-extrabold text-white">
      You
    </span>
    <p>
      <span className="token block text-4xl">{t.token}</span>
      <span className="text-muted">Your token</span>
    </p>
  </div>
);

function Line({ tracking: t }: { tracking: Tracking }) {
  const ahead = t.patientsAhead ?? 0;
  const board = useBoard().data?.doctors.find((d) => d.doctorId === t.doctorId);
  // The two answers can be a moment apart, so tokens are only shown while both describe the same queue.
  const agree =
    board &&
    (board.current?.token ?? null) === t.nowServing &&
    board.waitingCount > ahead &&
    (ahead >= board.next.length || board.next[ahead] === t.token);
  const more = ahead > STOPS_SHOWN ? ahead - (STOPS_SHOWN - 2) : 0;
  const ref = useSlide<HTMLOListElement>(`${ahead}`);
  const stop =
    'relative flex h-9 items-center lg:h-11 gap-4 pl-7 font-bold text-muted before:absolute before:inset-y-0 before:left-9 before:w-2 before:bg-route';
  return (
    <div>
      <div className="relative z-1 flex items-center justify-between gap-4 rounded-panel bg-route p-4 text-white">
        <p>
          <span className="block font-medium">
            {t.room}, {t.doctorName}
          </span>
          <span
            key={t.nowServing}
            className={`animate-rise block ${t.nowServing ? 'token text-3xl' : 'text-xl font-bold'}`}
          >
            {t.nowServing ?? 'Ready for the next patient'}
          </span>
        </p>
        {t.nowServing && <span className="text-right text-sm font-medium">Now serving</span>}
      </div>
      <ol ref={ref} aria-label="The line ahead of you">
        {Array.from({ length: more ? STOPS_SHOWN - 2 : ahead }, (_, i) => (
          // Counted back from the patient, so each person keeps their stop as the line moves up.
          <li key={ahead - i} data-key={`${ahead - i}`} className={stop}>
            <span className={STOP} />
            <span className="token">{(agree && board.next[i]) || (i === 0 ? 'Next' : 'Waiting')}</span>
          </li>
        ))}
        {more > 0 && (
          <li className={stop}>
            <span className={STOP} />
            {more} more people
          </li>
        )}
        <li aria-hidden className={`${stop} h-4`} />
        <li>
          <You tracking={t} />
        </li>
      </ol>
    </div>
  );
}
