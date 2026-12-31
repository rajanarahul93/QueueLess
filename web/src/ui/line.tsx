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

/** One doctor's queue as a line: the room's door, a stop for each named token, and a count of everyone behind them. */
export function QueueTrack({ doctor: d }: { doctor: DisplayBoard['doctors'][number] }) {
  const more = d.waitingCount - d.next.length;
  const ref = useSlide<HTMLDivElement>(d.next.join());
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
        {d.next.map((token) => (
          <div
            key={token}
            data-key={token}
            className="relative grid h-full max-w-24 min-w-0 flex-1 place-items-center before:absolute before:right-1/2 before:h-2 before:w-full before:bg-route first:before:w-1/2"
          >
            <span className={STOP} />
            <span className="token absolute top-14 text-sm max-lg:sr-only">{token}</span>
          </div>
        ))}
        {more > 0 && <span className="shrink-0 pl-1 text-sm font-bold text-route">+{more} more</span>}
      </div>
    </div>
  );
}
