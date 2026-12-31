import { addMinutes, toInstant, weekdayOf } from '../../core/time.ts';

export interface Interval {
  startAt: Date;
  endAt: Date;
}
export interface Rule {
  weekday: number;
  startMinute: number;
  endMinute: number;
}
export interface Calendar {
  slotMinutes: number;
  rules: Rule[];
  off: Interval[];
  extra: (Interval & { date: string })[];
  booked: Interval[];
}

export const overlaps = (a: Interval, b: Interval): boolean => a.startAt < b.endAt && b.startAt < a.endAt;
const contains = (outer: Interval, inner: Interval): boolean =>
  outer.startAt <= inner.startAt && inner.endAt <= outer.endAt;

export const minuteToTime = (minute: number): string =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
export const timeToMinute = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Working periods on one clinic-local date: weekly hours plus one-off extra hours. */
export function windowsOn(calendar: Calendar, date: string, tz: string): Interval[] {
  const weekly = calendar.rules
    .filter((r) => r.weekday === weekdayOf(date))
    .map((r) => ({
      startAt: toInstant(date, minuteToTime(r.startMinute), tz),
      endAt:
        r.endMinute === 1440
          ? addMinutes(toInstant(date, '23:59', tz), 1)
          : toInstant(date, minuteToTime(r.endMinute), tz),
    }));
  return [...weekly, ...calendar.extra.filter((e) => e.date === date)].sort((a, b) => +a.startAt - +b.startAt);
}

/** Whether an existing booking still falls inside the doctor's working time. */
export function fits(calendar: Calendar, appointment: Interval & { date: string }, tz: string): boolean {
  return (
    windowsOn(calendar, appointment.date, tz).some((w) => contains(w, appointment)) &&
    !calendar.off.some((o) => overlaps(o, appointment))
  );
}

export interface SlotState extends Interval {
  available: boolean;
}

/** All slots on a date that have not started, marked as available or not. */
export function slotsOn(calendar: Calendar, date: string, tz: string, now: Date, noticeMinutes: number): SlotState[] {
  const earliest = addMinutes(now, noticeMinutes);
  const slots: SlotState[] = [];
  for (const window of windowsOn(calendar, date, tz)) {
    // The calendar may cover a month. Comparing every slot with all of it was most of this function's cost.
    const booked = calendar.booked.filter((b) => overlaps(b, window));
    for (let start = window.startAt; ; start = addMinutes(start, calendar.slotMinutes)) {
      const slot = { startAt: start, endAt: addMinutes(start, calendar.slotMinutes) };
      if (slot.endAt > window.endAt) break;
      if (slot.startAt <= now) continue;
      if (calendar.off.some((o) => overlaps(o, slot))) continue;
      // Extra hours may overlap weekly hours. Keep the first grid.
      if (slots.some((s) => overlaps(s, slot))) continue;
      slots.push({ ...slot, available: slot.startAt >= earliest && !booked.some((b) => overlaps(b, slot)) });
    }
  }
  return slots.sort((a, b) => +a.startAt - +b.startAt);
}
