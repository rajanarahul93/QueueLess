import type { DisplayBoard } from '@queueless/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.ts';
import { useSlide } from '../lib/hooks.ts';
import { useLiveInterval } from '../lib/live.ts';
import { routeOf } from '../lib/route.ts';

/** The public board: what the waiting-room screen shows, tokens only. */
export const useBoard = () =>
  useQuery({
    queryKey: ['display', ''],
    queryFn: () => api.get<DisplayBoard>('/api/display'),
    refetchInterval: useLiveInterval(),
  });

/** The doctor's token letters in their colour. */
export const RouteBadge = ({ prefix, className = 'size-9 text-lg' }: { prefix: string; className?: string }) => (
  <span
    aria-hidden
    data-route={routeOf(prefix)}
    className={`grid shrink-0 place-items-center rounded-full bg-route font-extrabold text-white ${className}`}
  >
    {prefix}
  </span>
);

export const STOP = 'z-1 size-6 shrink-0 rounded-full border-6 border-route bg-surface';
const STOPS_SHOWN = 8;

/** One doctor's queue drawn as a line: the room's door at the front, and a stop for each person waiting. */
export function QueueTrack({ doctor: d }: { doctor: DisplayBoard['doctors'][number] }) {
  // Tokens are only known for the next few. Everyone further back is counted from the end, so they keep their stop.
  const people = Array.from({ length: d.waitingCount }, (_, i) => d.next[i] ?? `last-${d.waitingCount - i}`);
  const shown = people.length > STOPS_SHOWN ? people.slice(0, STOPS_SHOWN - 1) : people;
  const ref = useSlide<HTMLDivElement>(people.join());
  return (
    <div className="flex h-19 min-w-0 items-center">
      <div
        className={`z-1 w-30 shrink-0 rounded-control px-3 py-2 lg:w-34 ${d.current ? 'bg-route text-white' : 'bg-surface text-route ring-3 ring-route ring-inset'}`}
      >
        <p className="text-xs font-bold">{d.room}</p>
        <p
          key={d.current?.token}
          className={`token animate-rise ${d.current ? 'text-2xl/7' : 'text-base/7 lg:text-lg/7'}`}
        >
          {d.current?.token ?? (d.waitingCount ? 'Calling soon' : 'No queue')}
        </p>
      </div>
      <div ref={ref} className="flex h-full min-w-0 flex-1 items-center">
        {shown.map((key, i) => (
          <div
            key={key}
            data-key={key}
            className="relative grid h-full max-w-24 min-w-0 flex-1 place-items-center before:absolute before:right-1/2 before:h-2 before:w-full before:bg-route first:before:w-1/2"
          >
            <span className={STOP} />
            {d.next[i] && <span className="token absolute top-14 text-sm max-lg:sr-only">{d.next[i]}</span>}
          </div>
        ))}
        {people.length > shown.length && (
          <span className="pl-1 font-bold text-route">+{people.length - shown.length}</span>
        )}
      </div>
    </div>
  );
}
