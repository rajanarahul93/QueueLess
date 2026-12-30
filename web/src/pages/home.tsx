import type { DisplayBoard } from '@queueless/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.ts';
import { useLiveInterval } from '../lib/live.ts';
import { useSession, useClinic, HOME } from '../lib/session.ts';
import { LinkButton } from '../ui/kit.tsx';

export function Home() {
  const { data: user } = useSession();
  const clinic = useClinic();
  return (
    <section className="grid items-start gap-10 py-6 sm:py-12 lg:grid-cols-[1.25fr_1fr] lg:gap-14">
      <div>
        <h1 className="max-w-2xl text-4xl leading-[1.08] font-semibold sm:text-5xl xl:text-6xl">
          Know when to walk in, not how long to sit.
        </h1>
        <p className="mt-5 max-w-xl text-lg text-muted">
          Book a visit at {clinic.data?.name ?? 'the clinic'}, check in when you arrive and follow your place in the
          queue from your phone.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          {user ? (
            <LinkButton to={HOME[user.role]}>Open my page</LinkButton>
          ) : (
            <LinkButton to="/signup">Create an account</LinkButton>
          )}
          <LinkButton to="/doctors" variant="secondary">
            See doctors and times
          </LinkButton>
        </div>
      </div>
      <NowAtTheClinic />
    </section>
  );
}

/** The same live tokens as the waiting-room screen, so patients can look before they leave home. */
function NowAtTheClinic() {
  const board = useQuery({
    queryKey: ['display', ''],
    queryFn: () => api.get<DisplayBoard>('/api/display'),
    refetchInterval: useLiveInterval(),
  });
  // The page works without it, so a failure here stays quiet instead of alarming a visitor.
  if (board.isError && !board.data) return null;
  return (
    <section aria-labelledby="now" className="overflow-hidden rounded-panel bg-brand-900 text-white">
      <h2 id="now" className="px-5 pt-5 pb-3 text-lg font-semibold">
        At the clinic now
      </h2>
      <ul className="divide-y divide-white/15 px-5 pb-3" aria-busy={board.isPending}>
        {board.isPending
          ? Array.from({ length: 5 }, (_, i) => <li key={i} className="h-17" />)
          : board.data?.doctors.map((d) => (
              <li key={d.doctorId} className="flex h-17 items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="truncate font-medium">{d.doctorName}</p>
                  <p className="text-sm text-brand-100">
                    {d.waitingCount === 0 ? 'No one waiting' : `${d.waitingCount} waiting`}
                  </p>
                </div>
                {d.current && (
                  <p key={d.current.token} className="animate-rise text-right text-sm text-brand-100">
                    Now seeing
                    <span className="token block text-2xl text-white">{d.current.token}</span>
                  </p>
                )}
              </li>
            ))}
      </ul>
    </section>
  );
}

export function NotFound() {
  return (
    <div className="py-16 text-center">
      <h1 className="text-2xl font-semibold">We could not find that page</h1>
      <p className="mt-2 text-muted">The link may be old or mistyped.</p>
      <LinkButton to="/" className="mt-6">
        Go to the home page
      </LinkButton>
    </div>
  );
}
