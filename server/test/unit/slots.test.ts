import { describe, expect, it } from 'vitest';
import { fits, slotsOn, type Calendar } from '../../src/modules/doctors/slots.ts';
import { toInstant } from '../../src/core/time.ts';

const TZ = 'Asia/Kolkata';
const MONDAY = '2027-01-04';
const at = (time: string, date = MONDAY, tz = TZ) => toInstant(date, time, tz);
const range = (start: string, end: string) => ({ startAt: at(start), endAt: at(end) });
const calendar = (over: Partial<Calendar> = {}): Calendar => ({
  slotMinutes: 15,
  rules: [{ weekday: 1, startMinute: 540, endMinute: 600 }],
  off: [],
  extra: [],
  booked: [],
  ...over,
});
const early = at('06:00');
const starts = (c: Calendar, now = early, notice = 0) =>
  slotsOn(c, MONDAY, TZ, now, notice).map((s) => `${s.startAt.toISOString().slice(11, 16)}${s.available ? '' : '*'}`);

describe('slotsOn', () => {
  it('converts clinic wall time to UTC', () => {
    expect(starts(calendar())).toEqual(['03:30', '03:45', '04:00', '04:15']);
  });
  it('returns nothing on a day without hours', () => {
    expect(slotsOn(calendar(), '2027-01-05', TZ, early, 0)).toEqual([]);
  });
  it('removes slots that touch a break and marks booked slots as taken', () => {
    expect(starts(calendar({ off: [range('09:20', '09:30')], booked: [range('09:30', '09:45')] }))).toEqual([
      '03:30',
      '04:00*',
      '04:15',
    ]);
  });
  it('hides past slots and marks those inside the notice period as unavailable', () => {
    expect(starts(calendar(), at('09:15'), 20)).toEqual(['04:00*', '04:15']);
  });
  it('does not offer a partial slot at the end of a window', () => {
    expect(starts(calendar({ slotMinutes: 25 }))).toEqual(['03:30', '03:55']);
  });
  it('never overlaps extra hours with weekly hours', () => {
    const extra = [{ ...range('09:50', '10:20'), date: MONDAY }];
    expect(starts(calendar({ extra }))).toEqual(['03:30', '03:45', '04:00', '04:15', '04:35']);
  });
  it('blocks a slot that overlaps a booking made under another slot length', () => {
    expect(starts(calendar({ slotMinutes: 30, booked: [range('09:15', '09:30')] }))).toEqual(['03:30*', '04:00']);
  });
  it('keeps 9 am at 9 am across a daylight-saving change', () => {
    const c = calendar({ rules: [{ weekday: 7, startMinute: 540, endMinute: 555 }] });
    const first = (date: string) => slotsOn(c, date, 'America/New_York', new Date(0), 0)[0]!.startAt.toISOString();
    expect(first('2027-03-07')).toBe('2027-03-07T14:00:00.000Z');
    expect(first('2027-03-14')).toBe('2027-03-14T13:00:00.000Z');
  });
});

describe('fits', () => {
  it('detects bookings outside hours or inside a break', () => {
    const booking = { ...range('09:15', '09:30'), date: MONDAY };
    expect(fits(calendar(), booking, TZ)).toBe(true);
    expect(fits(calendar({ rules: [] }), booking, TZ)).toBe(false);
    expect(fits(calendar({ off: [range('09:29', '09:40')] }), booking, TZ)).toBe(false);
  });
});
