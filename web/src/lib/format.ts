const cache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = tz + JSON.stringify(options);
  let f = cache.get(key);
  if (!f) cache.set(key, (f = new Intl.DateTimeFormat('en-IN', { timeZone: tz, ...options })));
  return f;
}

/** All times are shown in the clinic's timezone, never the device's. */
export const time = (iso: string, tz: string) =>
  formatter(tz, { hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso));
export const day = (iso: string, tz: string) =>
  formatter(tz, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso));
export const dayTime = (iso: string, tz: string) => `${day(iso, tz)}, ${time(iso, tz)}`;

/** Clinic-local calendar date as YYYY-MM-DD. */
export const localDate = (at: Date, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(at);
export const dateLabel = (date: string, options: Intl.DateTimeFormatOptions) =>
  formatter('UTC', options).format(new Date(`${date}T12:00:00Z`));
export const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export const rupees = (amount: number) => (amount === 0 ? 'No fee' : `₹${amount.toLocaleString('en-IN')}`);

export function waitRange(estimate: { minMinutes: number; maxMinutes: number }): string {
  if (estimate.minMinutes === 0) return `under ${estimate.maxMinutes} min`;
  if (estimate.minMinutes === estimate.maxMinutes) return `about ${estimate.maxMinutes} min`;
  return `${estimate.minMinutes}–${estimate.maxMinutes} min`;
}
export const minutes = (value: number | null) => (value === null ? 'No data' : `${Math.round(value)} min`);
export const percent = (value: number | null) => (value === null ? 'No data' : `${(value * 100).toFixed(1)}%`);
