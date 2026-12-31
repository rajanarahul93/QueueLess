import type { DisplayBoard } from '@queueless/shared';
import { Link } from 'react-router';
import { dayTime, localDate, time } from '../lib/format.ts';
import { useDoctors } from '../lib/doctors.ts';
import { HOME, useClinic, useSession, useTimezone } from '../lib/session.ts';
import { routeOf } from '../lib/route.ts';
import { LinkButton, Skeleton } from '../ui/kit.tsx';
import { QueueTrack, RouteBadge, useBoard } from '../ui/line.tsx';

export function Home() {
  const { data: user } = useSession();
  return (
    <>
      <section className="grid items-end gap-x-16 gap-y-5 pb-8 lg:grid-cols-[1.35fr_1fr]">
        <h1 className="text-hero">See the clinic’s queue before you leave home</h1>
        <div>
          <p className="max-w-[40ch] text-lg text-muted">
            Book a time, check in when you arrive, and watch your place move up on your phone.
          </p>
          <div className="mt-5 flex flex-wrap gap-2.5">
            <LinkButton to="/doctors">Book a visit</LinkButton>
            {user ? (
              <LinkButton to={HOME[user.role]} variant="secondary">
                Open my page
              </LinkButton>
            ) : (
              <LinkButton to="/login" variant="secondary">
                I have a booking
              </LinkButton>
            )}
          </div>
        </div>
      </section>
      <NowAtTheClinic />
    </>
  );
}

/** The same live tokens as the waiting-room screen, so patients can look before they leave home. */
function NowAtTheClinic() {
  const board = useBoard();
  const clinic = useClinic();
  const waiting = board.data?.doctors.reduce((sum, d) => sum + d.waitingCount, 0);
  return (
    <section aria-labelledby="now">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-t-3 border-ink py-3.5">
        <h2 id="now" className="text-xl">
          {clinic.data?.name ?? 'The clinic'}, right now
        </h2>
        <span className="text-muted">{waiting === undefined ? '\u00a0' : `${waiting} waiting`}</span>
      </div>
      {board.isError && !board.data ? (
        <p className="border-t border-line py-6 text-muted">
          The live queue cannot be shown at the moment. You can still book a visit.
        </p>
      ) : (
        <ul aria-busy={board.isPending}>
          {board.data
            ? board.data.doctors.map((d) => <DoctorRow key={d.doctorId} doctor={d} />)
            : Array.from({ length: 5 }, (_, i) => (
                <li key={i} className={ROW}>
                  <Skeleton className="h-19 lg:col-span-3" />
                </li>
              ))}
        </ul>
      )}
    </section>
  );
}

const ROW =
  'grid min-h-38 grid-cols-[1fr_auto] items-center gap-x-3 border-t border-line py-3 lg:min-h-24 lg:grid-cols-[17rem_1fr_10rem] lg:gap-x-6';

function DoctorRow({ doctor: d }: { doctor: DisplayBoard['doctors'][number] }) {
  const tz = useTimezone();
  const card = useDoctors().data?.find((x) => x.id === d.doctorId);
  const free = card?.nextSlot;
  const today = free && localDate(new Date(free), tz) === localDate(new Date(), tz);
  return (
    <li data-route={routeOf(card?.tokenPrefix ?? d.current?.token ?? d.next[0] ?? 'A')} className={ROW}>
      <div className="flex min-w-0 items-center gap-3">
        <RouteBadge prefix={card?.tokenPrefix ?? ''} />
        <div className="min-w-0">
          <h3 className="truncate text-base/tight sm:text-lg/tight">{d.doctorName}</h3>
          <p className="truncate text-sm text-muted">{card?.specialty ?? '\u00a0'}</p>
        </div>
      </div>
      <div className="max-lg:order-last max-lg:col-span-2">
        <QueueTrack doctor={d} />
      </div>
      <div className="text-right">
        <p className="font-bold">{d.waitingCount === 0 ? 'No wait' : `${d.waitingCount} waiting`}</p>
        {free ? (
          <Link
            to={`/doctors/${d.doctorId}?at=${encodeURIComponent(free)}`}
            className="inline-flex min-h-10 items-center text-sm font-bold underline underline-offset-4"
          >
            <span className="max-sm:hidden">Book from&nbsp;</span>
            <span className="sm:hidden">From&nbsp;</span>
            {today ? time(free, tz) : dayTime(free, tz).split(',')[0]}
            <span className="sr-only"> with {d.doctorName}</span>
          </Link>
        ) : (
          <p className="min-h-10 text-sm text-muted">{card ? 'No free times' : '\u00a0'}</p>
        )}
      </div>
    </li>
  );
}

export function NotFound() {
  return (
    <div className="max-w-lg py-14">
      <span aria-hidden className="mb-5 block h-2 w-24 rounded-full bg-line-strong" />
      <h1 className="text-title">We could not find that page</h1>
      <p className="mt-2 text-muted">The link may be old or mistyped.</p>
      <LinkButton to="/" className="mt-6">
        Go to the home page
      </LinkButton>
    </div>
  );
}
