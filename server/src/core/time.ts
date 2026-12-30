import { DateTime } from 'luxon';

/** Calendar date (YYYY-MM-DD) of an instant in the clinic's timezone. */
export const localDateOf = (at: Date, tz: string): string => DateTime.fromJSDate(at, { zone: tz }).toISODate()!;

/** Converts a clinic-local date and HH:MM into a UTC instant. */
export const toInstant = (date: string, time: string, tz: string): Date =>
  DateTime.fromISO(`${date}T${time}`, { zone: tz }).toJSDate();

export const addDays = (date: string, days: number): string =>
  DateTime.fromISO(date, { zone: 'utc' }).plus({ days }).toISODate()!;

/** ISO weekday: 1 is Monday, 7 is Sunday. */
export const weekdayOf = (date: string): number => DateTime.fromISO(date, { zone: 'utc' }).weekday;

export const addMinutes = (at: Date, minutes: number): Date => new Date(at.getTime() + minutes * 60_000);
export const minutesBetween = (from: Date, to: Date): number => (to.getTime() - from.getTime()) / 60_000;

export const formatWhen = (at: Date, tz: string): string =>
  DateTime.fromJSDate(at, { zone: tz })
    .setLocale('en-US')
    .toFormat("ccc d LLL 'at' h:mm a")
    .replace(/AM|PM/, (m) => m.toLowerCase());
