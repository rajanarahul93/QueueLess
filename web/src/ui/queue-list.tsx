import type { QueueEntry } from '@queueless/shared';
import type { ReactNode } from 'react';
import { time, waitRange } from '../lib/format.ts';
import { useSlide } from '../lib/hooks.ts';
import { useTimezone } from '../lib/session.ts';
import { Badge } from './kit.tsx';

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

/** The waiting list. Rows slide to their new place when the order changes. */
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
    <ol ref={ref} aria-label={label} className="flex flex-col gap-2">
      {entries.map((e) => (
        <li
          key={e.id}
          data-key={e.id}
          className={`rounded-control border bg-surface px-4 py-3 ${e.isEmergency ? 'border-danger-600' : 'border-line'}`}
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="token w-20 text-2xl text-brand-700">{e.token}</span>
            <div className="min-w-0 flex-1 basis-40">
              <p className="flex flex-wrap items-center gap-2 font-semibold">
                <span className="truncate">{e.patientName}</span>
                <EntryBadges entry={e} />
              </p>
              <p className="text-sm text-muted">
                {placeReason(e, tz)}
                {(e.emergencyReason ?? e.reason) && ` · ${e.emergencyReason ?? e.reason}`}
              </p>
            </div>
            {e.estimate && (
              <span className="text-sm max-sm:pl-24 sm:text-right">
                <span className="mr-1 text-muted sm:mr-0 sm:block">Wait</span>
                <span className="font-semibold whitespace-nowrap tabular-nums">{waitRange(e.estimate)}</span>
              </span>
            )}
            {renderActions?.(e)}
          </div>
        </li>
      ))}
    </ol>
  );
}
