import type { Tracking } from '@queueless/shared';
import { useTimezone } from '../lib/session.ts';
import { time, waitRange } from '../lib/format.ts';

type Look = { heading: string; body: string; tone: 'calm' | 'near' | 'now' | 'done' };

function describe(t: Tracking): Look {
  switch (t.status) {
    case 'called':
      return { heading: `It’s your turn. Go to ${t.room}.`, body: `${t.doctorName} is ready for you.`, tone: 'now' };
    case 'in_consultation':
      return { heading: 'You’re with the doctor', body: `${t.doctorName}, ${t.room}`, tone: 'done' };
    case 'completed':
      return {
        heading: 'Visit complete',
        body: 'Thank you for coming. Please stop at reception on your way out.',
        tone: 'done',
      };
    case 'no_show':
      return {
        heading: 'You missed your turn',
        body: 'Please speak to reception. They can put you back in the queue.',
        tone: 'near',
      };
    case 'left':
      return { heading: 'You left the queue', body: 'If that is a mistake, please speak to reception.', tone: 'done' };
    case 'waiting': {
      const ahead = t.patientsAhead ?? 0;
      const people = ahead === 1 ? '1 person ahead of you' : `${ahead} people ahead of you`;
      if (ahead === 0) return { heading: 'You’re next', body: `Please wait near ${t.room}.`, tone: 'near' };
      return {
        heading: people,
        body:
          ahead <= 3
            ? 'Your turn is near. Please stay in the waiting room.'
            : 'You have time. We will tell you when your turn is near.',
        tone: ahead <= 3 ? 'near' : 'calm',
      };
    }
  }
}

const TONE = {
  calm: 'bg-brand-900 text-white',
  near: 'bg-amber-300 text-ink',
  now: 'bg-brand-600 text-white animate-attention',
  done: 'bg-sunken text-ink',
};

/** The patient's live place in the queue, drawn as the paper token they would normally hold. */
export function TicketCard({ tracking: t }: { tracking: Tracking }) {
  const look = describe(t);
  const tz = useTimezone();
  return (
    <article
      key={look.tone}
      aria-label={`Token ${t.token}`}
      className={`mx-auto w-full max-w-md rounded-3xl transition-colors duration-500 ${TONE[look.tone]}`}
    >
      <div className="px-6 pt-7 pb-5 text-center sm:px-8" style={{ minHeight: '15rem' }}>
        <p className="text-sm font-medium">Your token</p>
        <p className="token mt-1 text-7xl leading-none sm:text-8xl">{t.token}</p>
        <div aria-live="polite" aria-atomic="true" className="mt-5">
          <p className="text-xl font-semibold text-balance">{look.heading}</p>
          <p className="mt-1 text-balance">{look.body}</p>
        </div>
      </div>
      {/* The tear line, with a notch cut from each edge in the page's own colour. */}
      <div
        aria-hidden
        className="relative px-6 before:absolute before:top-1/2 before:left-0 before:size-5.5 before:-translate-1/2 before:rounded-full before:bg-canvas after:absolute after:top-1/2 after:right-0 after:size-5.5 after:translate-x-1/2 after:-translate-y-1/2 after:rounded-full after:bg-canvas"
      >
        <div className="border-t-2 border-dashed border-current opacity-30" />
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 px-6 pt-5 pb-7 sm:px-8">
        {t.status === 'waiting' && (
          <div>
            <dt className="text-sm">Estimated wait</dt>
            <dd className="token text-2xl">{t.estimate ? waitRange(t.estimate) : 'Not available'}</dd>
            {t.estimate && <dd className="text-sm">Around {time(t.estimate.startAt, tz)}</dd>}
          </div>
        )}
        <div>
          <dt className="text-sm">Now serving</dt>
          <dd className="token text-2xl">{t.nowServing ?? 'Nobody right now'}</dd>
        </div>
        <div className="col-span-2">
          <dt className="sr-only">Doctor</dt>
          <dd className="font-medium">
            {t.doctorName} · {t.room}
          </dd>
        </div>
      </dl>
    </article>
  );
}
