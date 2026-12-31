import type { QueueEntry } from '@queueless/shared';
import type { ReactNode } from 'react';
import { time, waitRange } from '../lib/format.ts';
import { useSlide } from '../lib/hooks.ts';
import { routeOf } from '../lib/route.ts';
import { useTimezone } from '../lib/session.ts';
import { Badge } from './kit.tsx';
import { STOP } from './line.tsx';

export const EntryBadges = ({ entry }: { entry: QueueEntry }) => (
  <>
    {entry.isEmergency && <Badge tone="danger">Emergency</Badge>}
    {entry.movedManually && <Badge>Moved</Badge>}
  </>
);

/** Why this patient has this place: their slot, or when they arrived. */
export function placeReason(entry: QueueEntry, tz: string): string {
  if (entry.kind === 'walk_in') return `Walk-in, arrived ${time(entry.checkedInAt, tz)}`;
  if (entry.slotAt && entry.effectiveAt !== entry.slotAt)
    return `Booked ${time(entry.slotAt, tz)}, arrived late ${time(entry.effectiveAt, tz)}`;
  return `Booked ${time(entry.slotAt ?? entry.effectiveAt, tz)}`;
}

/** The waiting list, drawn as the doctor's line. People slide to their new place when the order changes. */
export function QueueList({
  entries,
  renderActions,
  label,
}: {
  entries: QueueEntry[];
  label: string;
  renderActions?: (entry: QueueEntry) => ReactNode;
}) {
  const tz = useTimezone();
  const ref = useSlide<HTMLOListElement>(entries.map((e) => e.id).join());
  return (
    <ol ref={ref} aria-label={label} data-route={routeOf(entries[0]?.token ?? 'A')}>
      {entries.map((e) => (
        <li
          key={e.id}
          data-key={e.id}
          className="relative flex min-h-17 flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-2.5 pr-2 pl-13 before:absolute before:inset-y-0 before:-bottom-px before:left-4 before:w-2 before:bg-route last:before:bottom-auto last:before:h-8 has-[[data-row]:focus-visible]:bg-route-soft has-[[aria-expanded=true]]:bg-route-soft"
        >
          <span
            aria-hidden
            className={`absolute top-5 left-2 ${e.isEmergency ? STOP.replace('border-route', 'border-danger-600') : STOP}`}
          />
          <span className="token w-18 text-xl">{e.token}</span>
          <div className="min-w-0 flex-1 basis-40 max-sm:order-last max-sm:basis-full">
            <p className="flex flex-wrap items-center gap-2 font-bold">
              <span className="truncate">{e.patientName}</span>
              <EntryBadges entry={e} />
            </p>
            <p className="text-sm text-muted">
              {placeReason(e, tz)}
              {(e.emergencyReason ?? e.reason) && `, ${e.emergencyReason ?? e.reason}`}
            </p>
          </div>
          {e.estimate && (
            <span className="font-bold whitespace-nowrap tabular-nums max-sm:flex-1">
              <span className="sr-only">Wait </span>
              {waitRange(e.estimate)}
            </span>
          )}
          {renderActions?.(e)}
        </li>
      ))}
    </ol>
  );
}
