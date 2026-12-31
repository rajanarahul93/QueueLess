import { dayTime } from './format.ts';

/** Codes such as no_show read as words. */
export const words = (value: string) => value.replace(/[._]/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Times are shown in clinic time. Anything a person typed is left alone. */
const plain = (v: unknown, tz: string): string =>
  Array.isArray(v)
    ? v.map((x) => plain(x, tz)).join(', ')
    : /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(String(v))
      ? dayTime(String(v), tz)
      : /^[a-z]+(_[a-z]+)+$/.test(String(v))
        ? String(v).replaceAll('_', ' ')
        : String(v);

const KINDS: Record<string, string> = {
  appointment: 'Booked visit',
  walk_in: 'Walk-in',
  off: 'Time off',
  extra: 'Extra hours',
};

/** An audit entry's details as a sentence, or nothing when there are none. */
export const describeDetails = (details: Record<string, unknown>, tz: string): string =>
  Object.entries(details)
    .map(([k, v]) =>
      k === 'kind'
        ? (KINDS[String(v)] ?? words(String(v)))
        : `${words(k.replace(/([A-Z])/g, ' $1').toLowerCase())}: ${plain(v, tz)}`,
    )
    .join(', ');
