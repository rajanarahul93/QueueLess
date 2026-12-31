import type { DaySlots } from '@queueless/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { dateLabel, localDate, time } from '../lib/format.ts';
import { useClinic, useTimezone } from '../lib/session.ts';
import { Empty, ErrorState, Skeleton } from './kit.tsx';

const PARTS = [
  { label: 'Morning', until: 12 },
  { label: 'Afternoon', until: 17 },
  { label: 'Evening', until: 24 },
];
const hourIn = (iso: string, tz: string) =>
  Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(new Date(iso)));

/** Pick a day, then a time. Days without a free slot stay visible but cannot be chosen. */
export function SlotPicker({
  doctorId,
  value,
  onChange,
}: {
  doctorId: string;
  value: string | null;
  onChange: (startAt: string | null) => void;
}) {
  const tz = useTimezone();
  const clinic = useClinic();
  const days = Math.min(31, (clinic.data?.maxDaysAhead ?? 30) + 1);
  const [picked, setPicked] = useState<string | null>(value && localDate(new Date(value), tz));
  const query = useQuery({
    queryKey: ['slots', doctorId, days],
    queryFn: () => api.get<DaySlots[]>(`/api/doctors/${doctorId}/slots?days=${days}`),
    enabled: clinic.isSuccess,
  });
  if (query.isError) return <ErrorState error={query.error} retry={() => void query.refetch()} />;
  if (!query.data) {
    return (
      <div role="status" aria-label="Loading times" className="flex flex-col gap-5">
        <Skeleton className="h-20" />
        <Skeleton className="h-52" />
      </div>
    );
  }
  const isOpen = (d: DaySlots) => d.slots.some((s) => s.available);
  const firstOpen = query.data.find(isOpen);
  if (!firstOpen)
    return <Empty title={`No free times in the next ${days - 1} days`}>Try another doctor, or call reception.</Empty>;
  const current = query.data.find((d) => d.date === picked) ?? firstOpen;

  return (
    <div className="flex flex-col gap-5">
      <fieldset>
        <legend className="mb-2 text-lg font-extrabold">Day</legend>
        <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pt-1 pb-4">
          {query.data.map((d) => (
            <label
              key={d.date}
              className="relative flex min-w-16 shrink-0 cursor-pointer snap-start flex-col items-center rounded-control px-2 py-2 ring-2 ring-line ring-inset transition-colors hover:ring-ink has-checked:bg-ink has-checked:text-white has-checked:ring-ink has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink has-disabled:cursor-not-allowed has-disabled:text-muted has-disabled:ring-0"
            >
              <input
                type="radio"
                name="day"
                className="absolute inset-0 cursor-[inherit] opacity-0"
                disabled={!isOpen(d)}
                checked={d.date === current.date}
                onChange={() => {
                  setPicked(d.date);
                  onChange(null);
                }}
                aria-label={`${dateLabel(d.date, { weekday: 'long', day: 'numeric', month: 'long' })}${isOpen(d) ? '' : ', no free times'}`}
              />
              <span className="text-sm">{dateLabel(d.date, { weekday: 'short' })}</span>
              <span className={`token text-xl ${isOpen(d) ? '' : 'line-through decoration-1'}`}>
                {dateLabel(d.date, { day: 'numeric' })}
              </span>
              <span className="text-xs">{dateLabel(d.date, { month: 'short' })}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset key={current.date} className="animate-rise">
        <legend className="mb-3 text-lg font-extrabold">
          Time on {dateLabel(current.date, { weekday: 'long', day: 'numeric', month: 'long' })}
        </legend>
        <div className="flex flex-col gap-4">
          {PARTS.map((part, i) => {
            const from = PARTS[i - 1]?.until ?? 0;
            const slots = current.slots.filter(
              (s) => hourIn(s.startAt, tz) >= from && hourIn(s.startAt, tz) < part.until,
            );
            if (slots.length === 0) return null;
            return (
              <div key={part.label}>
                <p className="mb-2 text-sm text-muted">{part.label}</p>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-2">
                  {slots.map((s) => (
                    <label
                      key={s.startAt}
                      className="relative flex min-h-11 cursor-pointer items-center justify-center rounded-control font-bold tabular-nums ring-2 ring-line-strong ring-inset transition-colors hover:ring-ink has-checked:bg-ink has-checked:text-white has-checked:ring-ink has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink has-disabled:cursor-not-allowed has-disabled:text-sm has-disabled:font-medium has-disabled:text-muted has-disabled:line-through has-disabled:ring-0"
                    >
                      <input
                        type="radio"
                        name="slot"
                        className="absolute inset-0 cursor-[inherit] opacity-0"
                        disabled={!s.available}
                        checked={value === s.startAt}
                        onChange={() => onChange(s.startAt)}
                        aria-label={`${time(s.startAt, tz)}${s.available ? '' : ', taken'}`}
                      />
                      <span aria-hidden>{time(s.startAt, tz)}</span>
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}
